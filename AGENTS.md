# Runtime architecture

- Keep native model inference in `scripts/local-ai-server.mjs`, launched only by the Render Node entry point; native ONNX inference cannot run in the Lovable request runtime.
- Bind the model process to loopback and expose it only through the authenticated TanStack HTTP endpoint; the shared key prevents anonymous access to CPU inference.
- Existing AI functions prefer the Render endpoint for text and retain cloud fallbacks for unavailable inference or image input; preserve their credit and persistence behavior.
- Serialize and bound local inference requests to avoid simultaneous model workloads exhausting the web service's memory.