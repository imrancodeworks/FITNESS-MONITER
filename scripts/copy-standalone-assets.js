#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const standaloneDir = path.join(root, '.next', 'standalone');

if (fs.existsSync(standaloneDir)) {
  const publicSrc = path.join(root, 'public');
  const publicDest = path.join(standaloneDir, 'public');
  if (fs.existsSync(publicSrc)) {
    fs.cpSync(publicSrc, publicDest, { recursive: true, force: true });
    console.log('[standalone-assets] Copied public/ -> .next/standalone/public/');
  }

  const staticSrc = path.join(root, '.next', 'static');
  const staticDest = path.join(standaloneDir, '.next', 'static');
  if (fs.existsSync(staticSrc)) {
    fs.cpSync(staticSrc, staticDest, { recursive: true, force: true });
    console.log('[standalone-assets] Copied .next/static/ -> .next/standalone/.next/static/');
  }
  console.log('[standalone-assets] Standalone assets ready for production VPS deployment.');
} else {
  console.log('[standalone-assets] .next/standalone not found. Skipping asset copy.');
}
