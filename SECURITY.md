# Security

llmfix processes untrusted log streams, so its threat model prioritizes input poisoning and resource exhaustion. Lines are capped at 64 KiB and evaluation is streaming with constant memory; the first malformed line aborts the stream rather than accumulating.

Report security issues privately before opening a public issue. This project ships as a single dependency-free bundle; report suspected supply-chain concerns about the published package to the same channel.
