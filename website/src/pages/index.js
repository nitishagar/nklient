import React from 'react';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';

const FEATURES = [
  {
    title: 'Typed errors, honest retries',
    text: '11 error classes with stable codes, abort-aware exponential backoff, and granular timeouts. Assert err.code, never message text.'
  },
  {
    title: 'Secure redirects by default',
    text: 'HTTPS-downgrade blocking, private-network pivot blocking, loop detection and domain allow/block lists on every redirect chain.'
  },
  {
    title: 'Light and fast',
    text: '3 runtime dependencies. Config validation, LRU caches and multipart encoding are zero-dependency internals. ~1.5k localhost rps.'
  }
];

export default function Home() {
  const { siteConfig } = useDocusaurusContext();
  return (
    <Layout title={siteConfig.title} description={siteConfig.tagline}>
      <header className="nk-hero">
        <h1>nklient</h1>
        <p>{siteConfig.tagline}</p>
        <div className="nk-cta">
          <Link className="nk-btn nk-btn-primary" to="/docs/intro">
            Get started
          </Link>
          <Link className="nk-btn" to="https://github.com/nitishagar/nklient">
            GitHub
          </Link>
        </div>
        <pre className="nk-snippet">{`npm install nklient

const nklient = require('nklient');
const res = await nklient.get('https://api.example.com/users').exec();
console.log(res.body);`}</pre>
      </header>
      <main className="nk-cards">
        {FEATURES.map(f => (
          <section key={f.title} className="nk-card">
            <h3>{f.title}</h3>
            <p>{f.text}</p>
          </section>
        ))}
      </main>
    </Layout>
  );
}
