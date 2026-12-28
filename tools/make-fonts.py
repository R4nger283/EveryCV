"""Cuts the three open fonts down to what a CV needs.

    python -I tools/make-fonts.py <folder with the downloaded .ttf files>

In : SourceSans3.ttf, SourceSerif4.ttf, Commissioner.ttf (variable, from github.com/google/fonts)
Out: src/fonts/<name>-400.ttf and <name>-600.ttf

The same file is used twice: the browser draws the page with it and pdf.js puts it into the
PDF. So the line metrics are made identical in every table; otherwise Windows, macOS and
Linux would each pick a different baseline.
"""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SOURCE = Path(sys.argv[1])
TARGET = Path(__file__).resolve().parent.parent / "src" / "fonts"

# "Source" is a reserved font name, and a cut-down font counts as a modified one, so all get new names.
FONTS = {
    "sans": ("SourceSans3.ttf", "CV Sans", {}),
    "serif": ("SourceSerif4.ttf", "CV Serif", {"opsz": 11}),
    "round": ("Commissioner.ttf", "CV Round", {"slnt": 0, "FLAR": 0, "VOLM": 0}),
}

CHARACTERS = [
    # Latin, with Azerbaijani, Romanian, Welsh and Vietnamese
    *range(0x20, 0x7F), *range(0xA0, 0x180), 0x18F, 0x259, *range(0x218, 0x21C), *range(0x1E80, 0x1E86), 0x1E9E,
    0x1A0, 0x1A1, 0x1AF, 0x1B0, *range(0x1EA0, 0x1EFA), 0x2BB, 0x2BC,
    # Greek
    *range(0x384, 0x38B), 0x38C, *range(0x38E, 0x3A2), *range(0x3A3, 0x3CF),
    # Cyrillic: Russian, Ukrainian, Bulgarian, Serbian..., then Kazakh and its neighbours
    *range(0x400, 0x460), 0x490, 0x491, 0x492, 0x493, 0x49A, 0x49B, 0x4A2, 0x4A3, *range(0x4AE, 0x4B2), 0x4BA, 0x4BB,
    0x4D8, 0x4D9, 0x4E8, 0x4E9,
    # Punctuation, currencies, arrows
    *range(0x2010, 0x2016), *range(0x2018, 0x201F), 0x2020, 0x2021, 0x2022, 0x2026, 0x2030,
    0x2032, 0x2033, 0x2039, 0x203A, 0x20AB, 0x20AC, 0x20B4, 0x20B8, 0x20B9, 0x20BA, 0x20BC, 0x20BD, 0x2116, 0x2122,
    0x2190, 0x2191, 0x2192, 0x2193, 0x2212,
]


def make(job):
    key, weight = job
    file, family, axes = FONTS[key]
    font = TTFont(SOURCE / file, recalcTimestamp=False)  # so that running this again gives the same files
    font = instantiateVariableFont(font, {"wght": weight, **axes})

    options = subset.Options()
    options.layout_features = ["kern"]
    options.hinting = False
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    options.notdef_outline = True
    options.drop_tables += ["STAT", "MVAR", "HVAR", "DSIG", "meta"]
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=CHARACTERS)
    cutter.subset(font)

    style = "Regular" if weight == 400 else "SemiBold"
    names = font["name"]
    for record in list(names.names):
        if record.nameID in (1, 2, 3, 4, 6):
            names.removeNames(nameID=record.nameID)
    for name_id, text in {
        1: family, 2: "Regular", 3: f"{family} {style}", 4: f"{family} {style}",
        6: f"{family.replace(' ', '')}-{style}",
    }.items():
        names.setName(text, name_id, 3, 1, 0x409)

    hhea, os2 = font["hhea"], font["OS/2"]
    em = font["head"].unitsPerEm
    up, down = round(em * 0.96), round(em * 0.28)
    hhea.ascent = os2.sTypoAscender = os2.usWinAscent = up
    os2.usWinDescent = down
    hhea.descent = os2.sTypoDescender = -down
    hhea.lineGap = os2.sTypoLineGap = 0

    path = TARGET / f"{key}-{weight}.ttf"
    font.save(path)
    have = set(font.getBestCmap())
    missing = [f"U+{c:04X}" for c in CHARACTERS if c not in have]
    return f"{path.name} {path.stat().st_size} em {em} glyphs {len(font.getGlyphOrder())} missing {missing}"


if __name__ == "__main__":
    TARGET.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor(4) as pool:
        for line in pool.map(make, [(key, weight) for key in FONTS for weight in (400, 600)]):
            print(line)
