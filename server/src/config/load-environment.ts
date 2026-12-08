import { config } from 'dotenv';
import { setServers } from 'node:dns';
import { resolve } from 'node:path';

config({ path: resolve(__dirname, '../../.env') });

// Some networks block the DNS SRV lookups that `mongodb+srv://` connection strings need. Setting
// DNS_SERVERS (comma-separated, e.g. 8.8.8.8,1.1.1.1) makes Node use those resolvers instead.
const dnsServers = process.env.DNS_SERVERS?.split(',')
  .map((server) => server.trim())
  .filter(Boolean);
if (dnsServers?.length) setServers(dnsServers);
