// POST /api/form on Azure Static Web Apps.
import { app } from '@azure/functions';
import { submitForm } from './lib/form.mjs';

app.http('form', {
  route: 'form',
  methods: ['GET', 'POST'],
  authLevel: 'anonymous',
  handler: async (req) => {
    const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim().replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1');
    const { status, body } = await submitForm({ method: req.method, ip, readText: () => req.text() });
    return { status, jsonBody: body, headers: { 'Cache-Control': 'no-store' } };
  },
});
