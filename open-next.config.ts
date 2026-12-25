// OpenNext adapter: builds the Next.js site for Cloudflare Workers (npm run cf:build).
// Every page is rendered on each request, so there is no cache to store in R2 or D1.
import { defineCloudflareConfig } from '@opennextjs/cloudflare';

export default defineCloudflareConfig();
