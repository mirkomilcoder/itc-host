// Express starter: one page and a health check. ITC-HOST passes the port in $PORT.
import express from 'express';

const app = express();
app.get('/', (_req, res) => res.send('<!doctype html><title>Node on ITC-HOST</title><h1 style="font:600 28px system-ui">Express is running</h1>'));
app.get('/health', (_req, res) => res.json({ ok: true }));
const port = Number(process.env.PORT) || 3000;
app.listen(port, '0.0.0.0', () => console.log(`listening on ${port}`));
