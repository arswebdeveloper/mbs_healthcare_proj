const nodemailer = require('nodemailer');

function isSmtpConfigured() {
  const user = process.env.SMTP_USER || '';
  const pass = process.env.SMTP_PASS || '';
  return (
    Boolean(user) &&
    Boolean(pass) &&
    !pass.includes('your-16-char') &&
    !pass.includes('example')
  );
}

function createConfiguredTransporter() {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = String(process.env.SMTP_SECURE || 'true') === 'true';

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

async function sendEnquiryNotification(enquiry) {
  if (!isSmtpConfigured()) {
    return { deliveredVia: 'stored-only' };
  }
  try {
    const transporter = createConfiguredTransporter();
    const to = process.env.SMTP_USER || 'sales.mbshealthcare@gmail.com';
    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject: `New Website Enquiry (${enquiry.source.toUpperCase()}) - ${enquiry.name}`,
      text: [
        `Name: ${enquiry.name}`,
        `Phone: ${enquiry.phone}`,
        `Email: ${enquiry.email || 'N/A'}`,
        `Product: ${enquiry.product || 'General'}`,
        `Quantity: ${enquiry.quantity || 'N/A'}`,
        `Message: ${enquiry.message}`,
      ].join('\n'),
    });
    return { deliveredVia: 'smtp' };
  } catch (err) {
    console.warn('Enquiry SMTP notification failed:', err.message);
    return { deliveredVia: 'stored-only' };
  }
}

module.exports = {
  isSmtpConfigured,
  sendEnquiryNotification,
};
