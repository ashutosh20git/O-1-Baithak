// Import as a background job: the same upload key never starts the work twice, a reload can poll
// the same job, and cancelling stops it. Servers without the job endpoint use the direct import.
export async function importDocument(key, signal, request, wait = ms => new Promise(r => setTimeout(r, ms))) {
  let job;
  try { job = await request('import-jobs', { action: 'submit', key, idempotencyKey: key }, signal); }
  catch (error) { if (/not found/i.test(error.message)) return request('import', { key }, signal); throw error; }
  const cancel = () => request('import-jobs', { action: 'cancel', job: job.id }).catch(() => {});
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    for (let i = 0; i < 400; i++) {
      if (job.state === 'done') return job.result;
      if (job.state === 'failed') throw new Error(job.error || 'The import failed. Please retry.');
      if (job.state === 'cancelled') throw new Error('The import was cancelled.');
      await wait(Math.min(400 * 1.25 ** i, 2000));
      if (signal?.aborted) throw new Error('The import was cancelled.');
      job = await request('import-jobs', { action: 'poll', job: job.id }, signal);
    }
    cancel();
    throw new Error('The import is taking too long. Please retry.');
  } finally { signal?.removeEventListener('abort', cancel); }
}

