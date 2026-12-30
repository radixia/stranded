import { Normattiva } from '../src/fetcher.ts';
const n = new Normattiva({ dir: '.data/build' });
const [cmd, urn = '', date = ''] = process.argv.slice(2);
const key = await n.resolve(urn);
console.log(cmd === 'key' ? key : await n.akn(key, date));
