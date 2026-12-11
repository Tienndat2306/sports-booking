const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.resolve(__dirname, '../../../sports-booking-db/mongo/02-seed.js'), 'utf8');

// Execute the actual seed script against an in-memory collection adapter, not a live database.
function seed(collections) {
  const database = {
    getCollection(name) {
      if (!collections.has(name)) collections.set(name, new Map());
      const rows = collections.get(name);
      return {
        findOne(filter) { return [...rows.values()].find(row => row.facilityId === filter.facilityId); },
        replaceOne(filter, document) { rows.set(filter._id, structuredClone(document)); },
        updateOne(filter, update) { if (!rows.has(filter._id)) rows.set(filter._id, structuredClone(update.$setOnInsert)); },
        countDocuments() { return rows.size; }
      };
    }
  };
  vm.runInNewContext(source, { db: { getSiblingDB: () => database }, ISODate: value => new Date(value), print() {} });
}

test('fresh seed initializes one current policy per facility', () => {
  const collections = new Map();
  seed(collections);
  const policies = [...collections.get('policies').values()];
  assert.equal(policies.length, 2);
  assert.ok(policies.every(policy => policy.current && policy.version === 1));
});

test('rerunning seed preserves historic v1 and current v2 without changing their terms', () => {
  const old = { _id: 'POL-FAC01-v1', facilityId: 'FAC01', version: 1, current: false, depositPercent: 99 };
  const current = { _id: 'POL-FAC01-v2', facilityId: 'FAC01', version: 2, current: true, depositPercent: 50 };
  const rows = new Map([[old._id, structuredClone(old)], [current._id, structuredClone(current)]]);
  const collections = new Map([['policies', rows]]);
  seed(collections);
  seed(collections);
  assert.deepEqual(rows.get(old._id), old);
  assert.deepEqual(rows.get(current._id), current);
  assert.equal([...rows.values()].filter(policy => policy.facilityId === 'FAC01' && policy.current).length, 1);
});
