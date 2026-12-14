# Verification — V9 synthetic pilot
- Existing Model 2 suite: 96 tests passed (test_model2, test_v3, test_v4, test_v5), 54 passed (test_v6, test_v7, test_v8). Total 150.
- New integration and boundary tests: 12 passed (10 workflow tests, 2 HTTP/offline form tests). Total 162 Python tests passed, run in separate batches.
- Existing Model 1 JS assembly and selection functions called by integration tests without Ollama.
- JSX and JS syntax: 5 modified/new source files passed TypeScript parser.
- Chromium: generated HTML rendered in-memory; incomplete form blocked; N/A with evidence accepted; download and re-import succeeded. Local file navigation blocked by environment.
- Not run: npm full build and original Node/Playwright tests; npm dependencies unavailable offline, online installation timed out. No live service or actual company data.
