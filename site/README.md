# Documentation site

Builds [stranded.radixia.ai](https://stranded.radixia.ai) with VitePress from the Markdown files of this repository. Edit those files, not a copy: `prepare.mjs` reads them, points their links to the site or to GitHub, and stops at a link to a missing file.

- **Add a page:** add its source, address and menu name to [pages.mjs](pages.mjs). Decision records are added by themselves.
- **Look and feel:** colors and fonts come from [radixia/brand](https://github.com/radixia/brand), pinned to a commit in `package.json`.

```sh
cd site
npm ci --ignore-scripts
npm run dev      # preview on this machine
npm run build    # writes .vitepress/dist, fails on a broken link
```

## Publish

The site runs on AWS Amplify Hosting Gen 3 in `eu-west-1`, as the app `stranded-docs`. You need the AWS CLI, signed in to the account that owns it. Publish from an up-to-date `main`:

```sh
npm run build
aws amplifygen3 deploy --prebuilt --region eu-west-1                  # preview
aws amplifygen3 deploy --prebuilt --region eu-west-1 -e production    # the public site
```

The domain's DNS is at Cloudflare. Its records must stay "DNS only": with the proxy on, AWS cannot renew the certificate.
