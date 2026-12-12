import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@spotke/shared', '@spotke/db', '@spotke/ui'],
};

export default nextConfig;
