const nodemailer = require('nodemailer');

let cachedTransporter = null;

/**
 * Escape HTML special characters in user-supplied strings before embedding in emails.
 */
const escapeHtml = (value = '') =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Create or reuse a Nodemailer SMTP transporter configured via environment variables.
 */
const getTransporter = () => {
  if (cachedTransporter) return cachedTransporter;

  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE !== undefined
    ? process.env.SMTP_SECURE === 'true'
    : port === 465;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    throw new Error('SMTP credentials (SMTP_HOST, SMTP_USER, SMTP_PASS) are not configured.');
  }

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });

  return cachedTransporter;
};

/**
 * Send an email using the configured SMTP transporter.
 */
const sendMail = async ({ to, subject, html, text, replyTo }) => {
  const transporter = getTransporter();
  const fromEmail = process.env.SMTP_USER;

  return transporter.sendMail({
    from: `"DigiCampus Pro by DigiCoders" <${fromEmail}>`,
    to,
    ...(replyTo ? { replyTo } : {}),
    subject,
    text,
    html
  });
};

/**
 * Send admin alert and customer confirmation emails when a website enquiry is submitted.
 */
const sendEnquiryEmails = async (enquiry) => {
  const adminEmail = process.env.ENQUIRY_NOTIFY_EMAIL || process.env.SMTP_USER;
  const safeName = escapeHtml(enquiry.fullName);
  const safeEmail = escapeHtml(enquiry.email);
  const safePhone = escapeHtml(enquiry.phone);
  const safeCollege = escapeHtml(enquiry.collegeName);
  const safeEnquiryNo = escapeHtml(enquiry.enquiryNo);

  const adminHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #d1fae5; border-radius: 12px; overflow: hidden;">
      <div style="background: linear-gradient(90deg, #04140D, #008744); padding: 20px 24px; color: #ffffff;">
        <h2 style="margin: 0; font-size: 18px;">New Website Demo Enquiry Received</h2>
        <p style="margin: 6px 0 0; font-size: 13px; color: #a7f3d0;">DigiCampus Pro by DigiCoders &bull; Reference: ${safeEnquiryNo}</p>
      </div>
      <div style="padding: 24px; background: #ffffff; color: #1e293b;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 8px 0; color: #64748b; width: 150px;"><strong>Enquiry ID:</strong></td>
            <td style="padding: 8px 0; font-weight: 700; color: #008744;">${safeEnquiryNo}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #64748b;"><strong>Full Name:</strong></td>
            <td style="padding: 8px 0;">${safeName}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #64748b;"><strong>Official Email:</strong></td>
            <td style="padding: 8px 0;"><a href="mailto:${safeEmail}" style="color: #0077D4;">${safeEmail}</a></td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #64748b;"><strong>Phone / WhatsApp:</strong></td>
            <td style="padding: 8px 0;"><a href="tel:${safePhone}" style="color: #008744; font-weight: 600;">${safePhone}</a></td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #64748b;"><strong>College / Institute:</strong></td>
            <td style="padding: 8px 0; font-weight: 600;">${safeCollege}</td>
          </tr>
        </table>
      </div>
      <div style="padding: 14px 24px; background: #f0fdf4; font-size: 12px; color: #475569; border-top: 1px solid #d1fae5;">
        This lead has also been logged in the SuperAdmin Enquiries panel.
      </div>
    </div>
  `;

  const userHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #d1fae5; border-radius: 12px; overflow: hidden;">
      <div style="background: linear-gradient(90deg, #04140D, #008744); padding: 20px 24px; color: #ffffff;">
        <h2 style="margin: 0; font-size: 18px;">Thank You for Contacting DigiCampus Pro by DigiCoders</h2>
        <p style="margin: 6px 0 0; font-size: 13px; color: #fde68a;">Reference ID: ${safeEnquiryNo}</p>
      </div>
      <div style="padding: 24px; background: #ffffff; color: #1e293b; font-size: 14px; line-height: 1.6;">
        <p style="margin-top: 0;">Dear <strong>${safeName}</strong>,</p>
        <p>We have received your live demo request for <strong>${safeCollege}</strong>. Our institutional solutions team will reach out to you shortly on <strong>${safePhone}</strong>.</p>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">
          <p style="margin: 0 0 6px; font-weight: 700; color: #04140D;">Helpline &amp; Support</p>
          <p style="margin: 0; font-size: 13px; color: #475569;">Phone: +91 9198483820 &bull; +91 6394296293<br/>Email: info@digicampuspro.com<br/>Website: <a href="https://digicoders.in/" style="color: #008744;">https://digicoders.in/</a></p>
        </div>
        <p style="margin-bottom: 0;">Warm regards,<br/><strong>Team DigiCampus Pro by DigiCoders</strong></p>
      </div>
    </div>
  `;

  const results = await Promise.allSettled([
    sendMail({
      to: adminEmail,
      replyTo: enquiry.email,
      subject: `New Demo Enquiry (${enquiry.enquiryNo}) - ${enquiry.collegeName}`,
      text: `New Demo Enquiry ${enquiry.enquiryNo}\nName: ${enquiry.fullName}\nEmail: ${enquiry.email}\nPhone: ${enquiry.phone}\nInstitute: ${enquiry.collegeName}`,
      html: adminHtml
    }),
    sendMail({
      to: enquiry.email,
      subject: `Demo Request Received (${enquiry.enquiryNo}) - DigiCampus Pro by DigiCoders`,
      text: `Dear ${enquiry.fullName}, thank you for contacting DigiCampus Pro by DigiCoders for ${enquiry.collegeName}. Reference ID: ${enquiry.enquiryNo}. Our team will contact you shortly on ${enquiry.phone}.`,
      html: userHtml
    })
  ]);

  results.forEach((result, index) => {
    const label = index === 0 ? 'Admin notification email' : 'Enquirer confirmation email';
    if (result.status === 'rejected') {
      console.error(`${label} failed:`, result.reason?.message || result.reason);
    }
  });

  return results;
};

module.exports = {
  getTransporter,
  sendMail,
  sendEnquiryEmails
};
