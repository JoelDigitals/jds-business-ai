# Current tasks

## Self-hosted open-source AI
- [ ] Add a configurable Ollama/OpenAI-compatible provider to chat, document generation and the JDS Management API.
- [ ] Verify provider fallback behavior and deploy the updated functions.
- [ ] Connect the production model endpoint. Blocker: server URL and installed model have not been provided.

## JDS Management connection
- [x] Inspect the reported HTML/JSON error and the supplied follow-up response.
- [x] Verify that the existing AI API generates chat text and documents, not calendar entries or leave requests.
- [ ] Verify the exact failing request URL in JDS Management. Blocker: the actual URL or request details have not been provided.
- [ ] Verify calendar creation and leave submission in JDS Management. Blocker: no access to its code or action endpoints is available in this project.
