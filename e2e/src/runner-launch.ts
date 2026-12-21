import { chromium } from 'playwright';

export const launch = () =>
  chromium.launch({
    channel: process.env.E2E_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined), // needs an H.264 decoder
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
