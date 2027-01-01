# Security

## Reporting a problem

Please don't open a public issue for security problems. Use GitHub's private
[vulnerability reporting](https://github.com/naufalfahrozi/t3-gauge/security/advisories/new) instead.

## Things to keep private when you run this yourself

- `PUSH_SECRET` and `READ_TOKEN`. They live only in gitignored `.env` files.
- Your built `T3Gauge.prg`. The snapshot URL and read token are compiled into it, so anyone with the file can read your usage numbers. Don't share it or attach it to a release.
- Your Connect IQ developer key (`*.der`). Keep it outside the repo.
- Real snapshots in `pusher/out/`. Use `node pusher/sample-snapshot.mjs` for screenshots and bug reports.

The pusher asks T3 Code for a token with only the `orchestration:read` scope and a 5-minute lifetime, never logs it, and revokes it right after use.
