# Current tasks

## Self-hosted open-source AI
- [ ] Run an open-source model directly in the app's Render server, without a separate AI server.
- [ ] Connect chat, document generation and the JDS Management API to the local model runtime.
- [ ] Verify model startup, responses, fallback behavior and production build.

## JDS Management connection
- [x] Inspect the reported HTML/JSON error and the supplied follow-up response.
- [x] Verify that the existing AI API generates chat text and documents, not calendar entries or leave requests.
- [ ] Verify the exact failing request URL in JDS Management. Blocker: the actual URL or request details have not been provided.
- [ ] Verify calendar creation and leave submission in JDS Management. Blocker: no access to its code or action endpoints is available in this project.
