import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
type OpenApi = { paths?: Record<string, Record<string, { summary?: string }>> };
async function run() {
  const document = JSON.parse(await readFile(join(process.cwd(), 'docs', 'openapi.json'), 'utf8')) as OpenApi;
  const items = Object.entries(document.paths ?? {}).flatMap(([path, methods]) =>
    Object.entries(methods)
      .filter(([method]) => ['get', 'post', 'put', 'patch', 'delete'].includes(method))
      .map(([method, operation]) => ({
        name: `${method.toUpperCase()} ${path}`,
        request: {
          method: method.toUpperCase(),
          header:
            path.startsWith('/api/v1/public') || path.includes('/health/') || path.includes('/webhooks/')
              ? []
              : [{ key: 'Authorization', value: 'Bearer {{accessToken}}' }],
          url: { raw: `{{baseUrl}}${path}`, host: ['{{baseUrl}}'], path: path.split('/').filter(Boolean) },
          description: operation.summary ?? '',
        },
      })),
  );
  const collection = {
    info: { name: 'ORBIN AI API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    variable: [
      { key: 'baseUrl', value: 'http://localhost:3000' },
      { key: 'accessToken', value: '' },
    ],
    item: items,
  };
  await writeFile(join(process.cwd(), 'docs', 'postman.collection.json'), JSON.stringify(collection, null, 2));
  console.log(`generated docs/postman.collection.json (${items.length} requests)`);
}
void run();
