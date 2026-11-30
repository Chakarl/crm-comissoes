/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['pdf-parse', 'pdfjs-dist', '@napi-rs/canvas'],
  eslint: {
    ignoreDuringBuilds: true,
  },
}

module.exports = nextConfig