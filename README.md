# txwtf-spa

The TX.WTF web app: the single-page app a TX.WTF server serves at `/app`. It is
hand-written HTML, CSS and JavaScript with no build step, a client of the TX.WTF
API like [nicotina](https://github.com/cy-pca/nicotina).

It was carved out of [cy-pca/txwtf](https://github.com/cy-pca/txwtf), history
included ([roadmap](https://github.com/cy-pca/txwtf/blob/master/docs/roadmap/SPA_SPLIT.md)).

## Layout

- `web/` is the app, as installed under `share/txwtf-spa/web`: `index.html`,
  `js/`, `css/`, `img/` and `textures/`.
- `frontend/__tests__/` holds the jest unit tests, and `frontend/playwright/` the
  browser tests.
- `docs/FRONTEND.md` describes the app and its
  [contract with the backend](docs/FRONTEND.md#contract-with-the-backend): the
  `/app` routes, the branding IDs and `config.json`.

## Two ways to deploy

- **With the backend.** The TX.WTF server serves `web/` at `/app` and `/static`
  from `TXWTF_WEB_DIR`. No `config.json` is needed.
- **On its own.** Any static server serves `web/` at `/static`, with `/app` and
  `/app/*` answering `index.html`. A `config.json` beside `index.html` names
  the backend:

  ```json
  {"api_base": "https://tx.example.com", "public_base": "https://tx.example.com"}
  ```

  The backend lists this app's origin in `TXWTF_CORS_ORIGINS`.

## Tests

```bash
npm ci
npx jest
```

Playwright needs a server to test against. CI uses the stub backend, which
serves `web/` as the TX.WTF server does and answers the few API calls the specs
make for real (most stub the API in the page):

```bash
python3 tests/stub_txwtf.py --web web --port 8087 &
PLAYWRIGHT_TEST_BASE_URL=http://127.0.0.1:8087 npx playwright test
```

A nightly CI run also tests against a real backend, `txwtf-cp312` from
cvcpkg.org, serving this `web/` through `TXWTF_WEB_DIR`.

## Packages

Two cvcpkg packages are built from `recipes/` and published to cvcpkg.org
(org `cy-pca`) when a `v*` tag is pushed. The tag, `package.json` and both
recipes carry the same version.

- **`txwtf-spa`** is the web app alone, under `share/txwtf-spa/web`, with no
  runtime dependencies. Its `test.sh` checks the files and the contract with the
  backend.
- **`txwtf-full`** is a TX.WTF server with this web app. It has no files of its
  own beyond a marker, and depends on `txwtf-cp312` and `txwtf-spa` within the
  version ranges in its recipe. Its `test.sh` starts the backend with
  `TXWTF_WEB_DIR` at the web app and checks that `/app`, `/static/js/api.js`
  and `/static/js/embed.js` come from the right place.

```bash
cvcpkg install cy-pca/txwtf-full --prefix /opt/txwtf
TXWTF_WEB_DIR=/opt/txwtf/share/txwtf-spa/web /opt/txwtf/bin/txwtf backend ...
```

## License

MIT; see [LICENSE](LICENSE).
