// Entry point: restore the database from Postgres (if configured), then start the server.
const path = require('path');
const { restore } = require('./snapshot');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');
restore(DB_PATH)
  .catch((e) => {
    console.error('Could not restore the database from Postgres:', e.message);
    process.exit(1); // never start empty and overwrite the saved data
  })
  .then(() => require('./index'));
