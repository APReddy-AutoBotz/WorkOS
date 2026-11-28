export function startPeriodicWorker(run, intervalMs = 30_000) {
  let active;
  let stopped = false;
  const timer = setInterval(() => {
    if (stopped || active) return;
    active = Promise.resolve().then(run).finally(() => { active = undefined; });
  }, intervalMs);
  timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
    return active;
  };
}

export function createRuntimeShutdown(closePools) {
  let drain;
  const admit = (_request, response, next) => {
    if (!drain) return next();
    response.setHeader('Connection', 'close');
    response.setHeader('Cache-Control', 'no-store');
    response.status(503).json({status:'draining'});
  };
  function stop(server, workers) {
    if (!drain) {
      const closed = new Promise((resolve, reject) => {
        server.close(error => error && error.code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : resolve());
      });
      const operations = [closed, ...workers.map(stopWorker => stopWorker())];
      drain = Promise.allSettled(operations).then(async results => {
        await closePools();
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
      });
    }
    return drain;
  }
  return {admit, stop};
}
