import { Injectable } from '@angular/core';
import emailjs from '@emailjs/browser';
import { EMAILJS_CONFIG } from '../config/emailjs.config';

export interface EnquiryEmailPayload {
  name: string;
  mobileNo: string;
  toEmail: string;
  quantity?: string;
  product?: string;
  message?: string;
}

export interface EmailSendResult {
  contactSent: boolean;
  autoReplySent: boolean;
  missingPublicKey?: boolean;
  error?: string;
}

@Injectable({
  providedIn: 'root',
})
export class EmailJsService {
  isConfigured(): boolean {
    const key = (EMAILJS_CONFIG.publicKey || '').trim();
    return Boolean(key) && key !== 'YOUR_EMAILJS_PUBLIC_KEY';
  }

  async sendEnquiryEmails(
    payload: EnquiryEmailPayload
  ): Promise<EmailSendResult> {
    if (!this.isConfigured()) {
      return {
        contactSent: false,
        autoReplySent: false,
        missingPublicKey: true,
      };
    }

    const cleanName = payload.name.trim();
    const cleanMobile = payload.mobileNo.trim();
    const cleanEmail = payload.toEmail.trim();
    const cleanQuantity = (payload.quantity || '').trim() || 'Not specified';
    const cleanProduct =
      (payload.product || '').trim() || 'MBS Healthcare Surgical Dressings';
    const cleanMessage =
      (payload.message || '').trim() ||
      `Enquiry regarding ${cleanProduct}`;

    const contactParams = {
      name: cleanName,
      mobileNo: cleanMobile,
      toEmail: cleanEmail || 'Not provided',
      quantity: cleanQuantity,
      product: cleanProduct,
      message: cleanMessage,
    };

    try {
      await emailjs.send(
        EMAILJS_CONFIG.serviceId,
        EMAILJS_CONFIG.contactUsTemplateId,
        contactParams,
        { publicKey: EMAILJS_CONFIG.publicKey }
      );

      let autoReplySent = false;
      if (cleanEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        await emailjs.send(
          EMAILJS_CONFIG.serviceId,
          EMAILJS_CONFIG.autoReplyTemplateId,
          {
            name: cleanName,
            toEmail: cleanEmail,
            product: cleanProduct,
          },
          { publicKey: EMAILJS_CONFIG.publicKey }
        );
        autoReplySent = true;
      }

      return { contactSent: true, autoReplySent };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'text' in err
            ? String((err as { text: unknown }).text)
            : 'EmailJS delivery failed.';
      return {
        contactSent: false,
        autoReplySent: false,
        error: msg,
      };
    }
  }
}
