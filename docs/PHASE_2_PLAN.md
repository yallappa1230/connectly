# CONNECTLY Phase 2 — Stories, multi-device and encryption readiness

Branch: phase-2-stories-e2ee-readiness

## Included in this phase
- Friends-only stories with 24-hour expiry, text and image/video media.
- Private story-media bucket with membership-aware read policies.
- Existing message reactions and one-time QR friend connection are retained from the Phase 1 feature pack.
- Existing Supabase Auth and Realtime messaging synchronize account chat data across signed-in devices.
- Voice/video calling is not part of this product scope.

## End-to-end encryption: explicit release gate
The existing app stores message bodies as readable text in public.messages.content. HTTPS, Supabase Auth and RLS do not make this end-to-end encrypted. Do not show an E2EE lock or send sensitive messages through this transport.

The existing E2EE evaluation rejected a home-grown AES key scheme and documented Matrix Rust/WASM crypto as a browser-capable candidate. A production E2EE release still needs a Matrix homeserver (or another independently reviewed protocol service), per-device identity and verification, multi-device key sharing, encrypted attachments, recovery/revocation, and independent security review.

## Required architecture decision before enabling E2EE
Choose where the Matrix homeserver will run:
1. A managed Matrix-compatible homeserver (provider and plan must be selected by the project owner); or
2. A self-hosted homeserver with a domain, TLS, backups, monitoring and ongoing maintenance.

Until that choice is made and the full protocol flow is integrated and audited, the app must continue to disclose that current messages are not E2EE.

## Database
Apply supabase/stories.sql only after the existing Phase 1 security and feature-pack migrations have been reviewed. It is additive and does not alter existing message data. Do not apply it while the linked Supabase project is paused.

## Multi-device
Supabase Auth sessions and Realtime allow the same account's ordinary chat data to appear on multiple signed-in clients. This is account synchronization, not encrypted device-key synchronization. Once E2EE is introduced, every device must be separately verified and receive encrypted session keys through the selected protocol; private keys must never be uploaded as plaintext.
