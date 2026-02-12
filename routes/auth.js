/**
 * Authentication routes — Azure Identity-based login.
 * Uses @azure/identity to authenticate the user. On login, the server
 * triggers credential acquisition (browser popup or CLI). On success,
 * the user info is stored in the session.
 */
const express = require('express');
const { getCredential, getUserInfo, clearCredential, isAuthenticated } = require('../config/auth');

const router = express.Router();

// ─── Login ────────────────────────────────────────────────────────────────────
// Triggers Azure Identity authentication and stores result in session.
router.get('/login', async (req, res) => {
  try {
    // This will open browser popup if needed (InteractiveBrowserCredential)
    // or use existing az login session (AzureCliCredential)
    await getCredential();
    const user = await getUserInfo();

    // Store in session
    req.session.isAuthenticated = true;
    req.session.user = user;

    // Render the auth-complete page (closes popup if opened from login page)
    const returnTo = req.session.returnTo || '/expenses/dashboard';
    delete req.session.returnTo;

    res.render('auth-complete', {
      title: 'Login Successful',
      success: true,
      message: `Welcome, ${user.name}!`,
      userName: user.name,
      returnTo,
    });
  } catch (error) {
    console.error('Authentication error:', error);
    res.render('auth-complete', {
      title: 'Login Failed',
      success: false,
      message: 'Authentication failed. Make sure you have access to Azure. Try running "az login" in your terminal first.',
    });
  }
});

// ─── Auth Status (AJAX) ──────────────────────────────────────────────────────
router.get('/status', (req, res) => {
  res.json({
    isAuthenticated: !!(req.session && req.session.isAuthenticated),
    user: req.session?.user || null,
  });
});

// ─── Logout ───────────────────────────────────────────────────────────────────
router.get('/logout', (req, res) => {
  clearCredential();
  req.session.destroy(() => {
    res.redirect('/');
  });
});

module.exports = router;
