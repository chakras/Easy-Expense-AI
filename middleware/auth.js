/**
 * Authentication middleware.
 * Ensures users are authenticated via Microsoft Entra ID before accessing protected routes.
 */

/**
 * Middleware: Require authenticated session.
 * Redirects unauthenticated users to the login page (which triggers popup auth).
 */
function ensureAuthenticated(req, res, next) {
  if (req.session && req.session.isAuthenticated) {
    return next();
  }
  // Store the originally requested URL so we can redirect after login
  req.session.returnTo = req.originalUrl;
  req.flash('info', 'Please sign in to continue.');
  res.redirect('/');
}

/**
 * Middleware: Attach user info to response locals for EJS templates.
 */
function attachUserToLocals(req, res, next) {
  res.locals.isAuthenticated = req.session?.isAuthenticated || false;
  res.locals.user = req.session?.user || null;
  res.locals.currentPath = req.path;
  next();
}

module.exports = {
  ensureAuthenticated,
  attachUserToLocals,
};
