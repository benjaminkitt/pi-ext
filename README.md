# pi-ext

Monorepo of extensions for the [pi coding agent](https://github.com/badlogic/pi-mono).

## Packages

| Package | Description |
|---------|-------------|
| [pi-tokenjuice](./packages/pi-tokenjuice) | Tokenjuice output compaction for pi |

## Development

```bash
pnpm install
pnpm build
pnpm check
```

## Publishing

Each package is published independently via git tags:

```bash
# Tag and push to trigger the publish workflow
git tag pi-tokenjuice-v0.1.0
git push origin pi-tokenjuice-v0.1.0
```

## License

MIT
