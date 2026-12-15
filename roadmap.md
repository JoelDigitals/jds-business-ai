# Current tasks

## Self-hosted open-source AI
- [x] Prepare the local CPU model process and supervise it from the existing Render entry point.
- [x] Add authenticated text inference and prefer it in chat, document generation and the JDS Management API.
- [x] Verify a real local response with the smaller Qwen model and test process validation plus provider fallback.
- [ ] Activate and verify production Render inference with the default model. Blocker: deployment, adequate Render memory and matching LOCAL_AI_API_KEY in Render require the user's hosting access.

## JDS Management connection
- [x] Inspect the reported HTML/JSON error and the supplied follow-up response.
- [x] Verify that the existing AI API generates chat text and documents, not calendar entries or leave requests.
- [ ] Verify the exact failing request URL in JDS Management. Blocker: the actual URL or request details have not been provided.
- [ ] Verify calendar creation and leave submission in JDS Management. Blocker: no access to its code or action endpoints is available in this project.
