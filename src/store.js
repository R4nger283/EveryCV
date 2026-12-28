// Where the CVs are kept: in the storage of the browser, every CV under a name of its own.

const CV_STORE = 'everycv:', OPEN_STORE = 'everycv-open';

let lastId = 0;
/** Later ids are larger, so sorting them puts the CVs in the order in which they were made. */
const newId = () => (lastId = Math.max(lastId + 1, Date.now())).toString(36);

/** The browser may have switched its storage off, or it may be full. Then the answer is `otherwise`. */
function withStorage(action, otherwise = null) {
  try { return action(localStorage); } catch { return otherwise; }
}

const writeCv = (id, cv) => withStorage(storage => { storage.setItem(CV_STORE + id, JSON.stringify(cv)); return true; }, false);
const dropCv = id => withStorage(storage => storage.removeItem(CV_STORE + id));

/** All CVs that were kept, by id. The first versions had room for one CV only and kept it under other names. */
function readCvs() {
  const cvs = new Map();
  withStorage(storage => {
    for (const key of Object.keys(storage)) {
      const text = storage.getItem(key);
      let cv;
      try { cv = readCv(JSON.parse(text)); } catch { continue; } // something else
      if (key.startsWith(CV_STORE)) {
        cvs.set(key.slice(CV_STORE.length), cv);
      } else if (!isEmpty(cv)) {
        const id = newId();
        cvs.set(id, cv);
        storage.setItem(CV_STORE + id, text);
        storage.removeItem(key); // only now, when it has arrived in its new place
      }
    }
  });
  return cvs;
}
