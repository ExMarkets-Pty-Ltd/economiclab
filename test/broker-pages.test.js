const assert = require('node:assert/strict');
const test = require('node:test');
const {
  brokers,
  filterBrokers,
  sortBrokers,
  sortDirectoryBrokers,
  addComparisonId,
  removeComparisonId,
  getInitialComparisonIds
} = require('../assets/js/broker-pages.js');

test('broker search, regulation, and account filters combine against available data', () => {
  const results = filterBrokers(brokers, {
    search: 'HF Markets',
    regulation: 'FSCA, FSP Number: 46632',
    accountType: 'Pro'
  });

  assert.deepEqual(results.map((broker) => broker.id), ['hfm']);
  assert.deepEqual(filterBrokers(brokers, { accountType: 'missing' }), []);
});

test('broker sorting supports ascending and descending order without mutating input', () => {
  const input = brokers.slice();
  assert.deepEqual(sortBrokers(input, 'name', 'asc').map((broker) => broker.name), [
    'BlackBull Markets',
    'FP Markets',
    'HFM',
    'XM'
  ]);
  assert.deepEqual(sortBrokers(input, 'name', 'desc').map((broker) => broker.name), [
    'XM',
    'HFM',
    'FP Markets',
    'BlackBull Markets'
  ]);
  assert.deepEqual(input, brokers);
});

test('directory defaults to FP Markets first and preserves visitor-selected sorting', () => {
  const input = brokers.slice().reverse();

  assert.deepEqual(sortDirectoryBrokers(input).map((broker) => broker.id), [
    'fp-markets',
    'blackbull-markets',
    'hfm',
    'xm'
  ]);
  assert.deepEqual(sortDirectoryBrokers(input, 'name', 'asc').map((broker) => broker.name), [
    'BlackBull Markets',
    'FP Markets',
    'HFM',
    'XM'
  ]);
  assert.deepEqual(sortDirectoryBrokers(input, 'name', 'desc').map((broker) => broker.name), [
    'XM',
    'HFM',
    'FP Markets',
    'BlackBull Markets'
  ]);
  assert.deepEqual(input, brokers.slice().reverse());
});

test('FP Markets $2 minimum is funding-option-qualified while its account-type amount remains documented', () => {
  const fpMarkets = brokers.find((broker) => broker.id === 'fp-markets');

  assert.equal(fpMarkets.minimumDeposit, '$2');
  assert.match(fpMarkets.minimumDepositDetails, /minimum applies only to the qualifying funding option/);
  assert.match(fpMarkets.minimumDepositDetails, /other payment methods or account types may have higher minimums/);
  assert.match(fpMarkets.minimumDepositDetails, /AUD 100 or equivalent for Standard and Raw MT4\/MT5 accounts/);
});

test('comparison selection ignores unknown and duplicate ids and removes selected brokers', () => {
  const initial = getInitialComparisonIds('?brokers=xm,fp-markets,xm,unknown');
  assert.deepEqual(initial, ['xm', 'fp-markets']);
  assert.deepEqual(addComparisonId(initial, 'xm'), initial);
  assert.deepEqual(addComparisonId(initial, 'hfm'), ['xm', 'fp-markets', 'hfm']);
  assert.deepEqual(addComparisonId(initial, 'unknown'), initial);
  assert.deepEqual(removeComparisonId(initial, 'xm'), ['fp-markets']);
});
