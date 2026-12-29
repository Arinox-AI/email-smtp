// Runs the site on this computer the way Vercel does. Vercel does not use this file.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import handler from '../src/app.js';

const { headers } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url)));
const files = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
const port = Number(process.env.PORT || 3000);

export const server = createServer(async (req, res) => {
  for (const { key, value } of headers[0].headers) res.setHeader(key, value);
  const file = files[req.url.split('?')[0]];
  if (!file) return handler(req, res);
  res.setHeader('Content-Type', `${file[1]}; charset=utf-8`);
  res.end(await readFile(new URL(`../public/${file[0]}`, import.meta.url)));
}).listen(port, '127.0.0.1', () => console.log(`Open http://localhost:${port}`));
