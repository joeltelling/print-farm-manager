// The fileSize limit on POST /api/gcodes/upload. Lives in its own file because route
// modules hold a module-level router: mounting the factory a second time in
// gcodes.test.js with a smaller limit would leave the first upload handler matching.
const request  = require('supertest');
const express  = require('express');
const Database = require('better-sqlite3');
const path     = require('path');
const fs       = require('fs');
const os       = require('os');

const GCODE_DIR = path.join(__dirname, '..', 'gcode');
const SMALL_LIMIT = 1024;

let db, app;

beforeAll(() => {
  if (!fs.existsSync(GCODE_DIR)) fs.mkdirSync(GCODE_DIR, { recursive: true });

  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE gcodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      part_id INTEGER NOT NULL,
      printer_model TEXT NOT NULL,
      filename TEXT NOT NULL,
      filepath TEXT NOT NULL,
      parts_per_plate INTEGER NOT NULL,
      est_print_secs INTEGER,
      material_grams REAL,
      ams_slot INTEGER,
      allowed_groups TEXT,
      required_material TEXT,
      required_color TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE printer_models (
      model_id  TEXT PRIMARY KEY,
      label     TEXT NOT NULL,
      connector TEXT NOT NULL
    );
  `);
  db.exec(`INSERT INTO printer_models VALUES ('mk4s', 'MK4S', 'prusa')`);

  app = express();
  app.use(express.json());
  app.use('/api/gcodes', require('../routes/gcodes')(db, null, { maxUploadBytes: SMALL_LIMIT }));
});

const tmpFiles = [];
function makeTempFile(name, bytes) {
  const p = path.join(os.tmpdir(), name);
  fs.writeFileSync(p, Buffer.alloc(bytes, 'G'));
  tmpFiles.push(p);
  return p;
}

afterAll(() => {
  for (const f of tmpFiles) if (fs.existsSync(f)) fs.unlinkSync(f);
  for (const f of fs.readdirSync(GCODE_DIR)) {
    if (/_limits_(small|big)\.gcode$/.test(f)) fs.unlinkSync(path.join(GCODE_DIR, f));
  }
});

function upload(file, partId) {
  return request(app)
    .post('/api/gcodes/upload')
    .attach('file', file)
    .field('part_id', String(partId))
    .field('parts_per_plate', '1')
    .field('printer_model', 'mk4s');
}

describe('POST /api/gcodes/upload: fileSize limit', () => {
  test('default limit is 500 MB', () => {
    expect(require('../routes/gcodes').MAX_UPLOAD_BYTES).toBe(500 * 1024 * 1024);
  });

  test('accepts a file under the limit', async () => {
    const res = await upload(makeTempFile('pfm_limits_small.gcode', SMALL_LIMIT / 2), 1);
    expect(res.status).toBe(201);
    expect(res.body.filename).toBe('pfm_limits_small.gcode');
    expect(fs.existsSync(path.join(GCODE_DIR, res.body.filepath))).toBe(true);
  });

  test('rejects an over-limit file with 400 "File too large" and leaves no partial file', async () => {
    // Separate part_id from the accepted test so, with the limit removed, this would
    // succeed with 201 rather than tripping the (part_id, printer_model) 409.
    const rowsBefore = db.prepare('SELECT COUNT(*) AS n FROM gcodes').get().n;

    const res = await upload(makeTempFile('pfm_limits_big.gcode', SMALL_LIMIT * 4), 2);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('File too large');
    expect(db.prepare('SELECT COUNT(*) AS n FROM gcodes').get().n).toBe(rowsBefore);
    expect(fs.readdirSync(GCODE_DIR).filter(f => f.endsWith('_pfm_limits_big.gcode'))).toEqual([]);
  });
});
