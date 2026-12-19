const nodemailer = require('nodemailer');

function hasRealCreds(user, pass) {
  return (
    Boolean(user) &&
    Boolean(pass) &&
    !String(pass).includes('your-16-char') &&
    !String(pass).includes('example')
  );
}

function getOtpSmtpConfig() {
  const otpUser = process.env.OTP_SMTP_USER || '';
  const otpPass = process.env.OTP_SMTP_PASS || '';
  if (hasRealCreds(otpUser, otpPass)) {
    return {
      host: process.env.OTP_SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.OTP_SMTP_PORT || 465),
      secure: String(process.env.OTP_SMTP_SECURE || 'true') === 'true',
      user: otpUser,
      pass: otpPass,
      from:
        process.env.OTP_SMTP_FROM ||
        `"MBS Healthcare Account Security" <${otpUser}>`,
    };
  }
  return null;
}

function buildOtpEmailHtml({ name, otp, expiresAtTime }) {
  return `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:520px;margin:0 auto;padding:28px;border:1px solid #dbe5f1;border-radius:14px;background:#ffffff;color:#0c1f38;">
      <div style="font-size:12px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;color:#e5531d;margin-bottom:6px;">MBS Healthcare Admin Security</div>
      <h2 style="margin:0 0 12px;font-size:20px;">Password Reset Verification Code</h2>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#4b617b;">
        Hello ${name || 'Administrator'},<br/>
        Use the 6-digit one-time verification code below to reset your MBS Healthcare Admin Portal password:
      </p>
      <div style="margin:18px 0;padding:16px;text-align:center;background:#f3f7fc;border:1px solid #d7e3f0;border-radius:12px;">
        <span style="font-size:32px;font-weight:800;letter-spacing:8px;color:#0c1f38;">${otp}</span>
      </div>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#4b617b;">
        This OTP is valid for <strong>15 minutes</strong> (till ${expiresAtTime || 'shortly'}) and was sent exclusively to your registered email ID.
      </p>
    </div>
  `;
}

/**
 * Server-side OTP mail dispatcher (never leaks OTP back to browser).
 * Supports EmailJS REST API (separate OTP account), dedicated SMTP, Brevo, or Resend.
 */
async function sendDedicatedOtpEmail({ name, toEmail, otp, expiresAtTime }) {
  const emailJsService = (process.env.EMAILJS_OTP_SERVICE_ID || '').trim();
  const emailJsTemplate = (process.env.EMAILJS_OTP_TEMPLATE_ID || '').trim();
  const emailJsPublic = (process.env.EMAILJS_OTP_PUBLIC_KEY || '').trim();
  const emailJsPrivate = (process.env.EMAILJS_OTP_PRIVATE_KEY || '').trim();

  if (emailJsService && emailJsTemplate && emailJsPublic && emailJsPrivate) {
    const resp = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id: emailJsService,
        template_id: emailJsTemplate,
        user_id: emailJsPublic,
        accessToken: emailJsPrivate,
        template_params: {
          toEmail,
          passcode: otp,
          time: expiresAtTime || '15 minutes',
          company_name: 'MBS Healthcare',
        },
      }),
    });
    if (!resp.ok) {
      const errTxt = await resp.text();
      throw new Error(`OTP EmailJS server delivery failed (${resp.status}): ${errTxt}`);
    }
    return { deliveredVia: 'otp-emailjs-server' };
  }

  const smtp = getOtpSmtpConfig();
  const subject = 'MBS Healthcare Admin - Password Reset OTP';
  const textBody = [
    `Hello ${name || 'Administrator'},`,
    '',
    `Your 6-digit Password Reset OTP for MBS Healthcare Admin is: ${otp}`,
    '',
    `This OTP is valid for 15 minutes (till ${expiresAtTime || 'shortly'}).`,
  ].join('\n');
  const htmlBody = buildOtpEmailHtml({ name, otp, expiresAtTime });

  if (smtp) {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: { user: smtp.user, pass: smtp.pass },
    });
    await transporter.sendMail({
      from: smtp.from,
      to: toEmail,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return { deliveredVia: 'otp-smtp' };
  }

  const brevoKey = (process.env.BREVO_API_KEY || '').trim();
  const brevoSender = (process.env.BREVO_SENDER_EMAIL || '').trim();
  if (brevoKey && brevoSender) {
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': brevoKey },
      body: JSON.stringify({
        sender: {
          name: process.env.BREVO_SENDER_NAME || 'MBS Healthcare Security',
          email: brevoSender,
        },
        to: [{ email: toEmail, name: name || toEmail }],
        subject,
        htmlContent: htmlBody,
        textContent: textBody,
      }),
    });
    if (!resp.ok) {
      throw new Error(`Brevo OTP delivery failed (${resp.status})`);
    }
    return { deliveredVia: 'brevo' };
  }

  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  if (resendKey) {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from:
          process.env.RESEND_FROM ||
          'MBS Healthcare Security <onboarding@resend.dev>',
        to: [toEmail],
        subject,
        html: htmlBody,
        text: textBody,
      }),
    });
    if (!resp.ok) {
      throw new Error(`Resend OTP delivery failed (${resp.status})`);
    }
    return { deliveredVia: 'resend' };
  }

  const err = new Error(
    'Server OTP dispatch is not configured in server/.env. Add EMAILJS_OTP_PRIVATE_KEY (and enable non-browser API in EmailJS Security) or configure OTP_SMTP_USER/OTP_SMTP_PASS.'
  );
  err.statusCode = 503;
  throw err;
}

module.exports = {
  sendDedicatedOtpEmail,
};
