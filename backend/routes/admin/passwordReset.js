const express = require('express');
const router = express.Router();
const {
    handleForgotPassword,
    handleVerifyOtp,
    handleResetPassword,
} = require('../../utils/passwordResetHelper');

router.post('/forgot-password', (req, res) => handleForgotPassword(req, res, 'admin'));
router.post('/verify-reset-token', (req, res) => handleVerifyOtp(req, res, 'admin'));
router.post('/reset-password', (req, res) => handleResetPassword(req, res, 'admin'));

module.exports = router;
