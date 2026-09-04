// @ts-check

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'nklient',
  tagline: 'Secure, observable HTTP client for Node.js — 3 runtime deps, fully typed errors',
  favicon: 'img/favicon.svg',

  url: 'https://nitishagar.github.io',
  baseUrl: '/nklient/',

  organizationName: 'nitishagar',
  projectName: 'nklient',

  onBrokenLinks: 'throw',

  markdown: {
    hooks: {
      onBrokenMarkdownLinks: 'throw'
    }
  },

  i18n: {
    defaultLocale: 'en',
    locales: ['en']
  },

  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          sidebarPath: './sidebars.js',
          routeBasePath: 'docs'
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css'
        }
      })
    ]
  ],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      navbar: {
        title: 'nklient',
        items: [
          {
            type: 'docSidebar',
            sidebarId: 'docsSidebar',
            position: 'left',
            label: 'Docs'
          },
          {
            href: 'https://github.com/nitishagar/nklient',
            label: 'GitHub',
            position: 'right'
          },
          {
            href: 'https://www.npmjs.com/package/nklient',
            label: 'npm',
            position: 'right'
          }
        ]
      },
      footer: {
        style: 'dark',
        links: [
          {
            title: 'Docs',
            items: [
              { label: 'Getting started', to: '/docs/intro' },
              { label: 'Redirect-security guards', to: '/docs/guards' },
              { label: 'Error catalog', to: '/docs/errors' }
            ]
          },
          {
            title: 'Project',
            items: [
              { label: 'GitHub', href: 'https://github.com/nitishagar/nklient' },
              { label: 'npm', href: 'https://www.npmjs.com/package/nklient' },
              { label: 'Changelog', href: 'https://github.com/nitishagar/nklient/blob/master/CHANGELOG.md' }
            ]
          }
        ],
        copyright: 'Apache-2.0 licensed. Built with Docusaurus.'
      }
    })
};

module.exports = config;
