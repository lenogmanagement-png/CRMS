'use strict';

// Express error boundary. Driver messages can contain SQL or business values.
module.exports = function runtimeErrors(error, req, res, next) {
  if (res.headersSent) return next(error);
  const code = /^[A-Z0-9_]{1,64}$/.test(error?.code || '') ? error.code : 'CRM_REQUEST_ERROR';
  const sqlite = code.startsWith('SQLITE_');
  const transient = /^SQLITE_(BUSY|LOCKED|IOERR|CANTOPEN|READONLY|FULL)(_|$)/.test(code);
  const status = transient ? 503 : sqlite ? 500 : (error.status >= 400 && error.status < 500 ? error.status : 500);
  console.error('crm:', JSON.stringify({ event: 'request-failed', code, status }));
  res.setHeader('Cache-Control', 'no-store');
  if (transient) res.setHeader('Retry-After', '2');
  res.status(status).json({
    error: transient ? 'CRM storage is temporarily unavailable. Check the current record before retrying any change.' : status >= 500 ? 'The CRM request could not be completed. Please try again later.' : 'The request could not be processed. Check its format and size.',
    code,
  });
};
