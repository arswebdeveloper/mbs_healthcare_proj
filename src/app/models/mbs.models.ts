export interface ProductSpec {
  label: string;
  value: string;
}

export interface Product {
  id: string;
  name: string;
  category: string;
  price: number | null;
  unit: string;
  description: string;
  specs: ProductSpec[];
  features: string[];
  images: string[];
  inStock: boolean;
  updatedAt: string;
}

export interface ClientHospital {
  name: string;
  wide: boolean;
  image: string | null;
  title: string | null;
  subtitle: string | null;
}

export interface EnquiryMail {
  id: string;
  name: string;
  phone: string;
  email?: string;
  product?: string;
  quantity?: string;
  message: string;
  source: 'contact' | 'quote' | 'callback';
  createdAt: string;
  status: 'New' | 'Quoted' | 'Replied';
  isMasked?: boolean;
}

export interface MonthlyMetric {
  monthKey: string; // e.g. '2026-12'
  label: string;    // e.g. 'Dec 2026'
  mailsCount: number;
  visitorsCount: number;
  interestsCount: number;
}

export interface ProductInterest {
  productId: string;
  productName: string;
  views: number;
  enquiries: number;
  lastInterestedAt: string;
}

export interface AdminUser {
  id?: string;
  email: string;
  name: string;
  role: string;
}

export interface AdminAccessUser {
  id: string;
  name: string;
  email: string;
  role: string;
  hasAccess: boolean;
  isPrimary: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  passwordUpdatedAt?: string | null;
}

export interface SecurityEvent {
  id: string;
  type:
    | 'otp_requested'
    | 'otp_verified'
    | 'password_reset_otp'
    | 'password_changed'
    | 'admin_reset_password'
    | 'pii_revealed';
  email: string;
  name: string;
  detail: string;
  timestamp: string;
}

export interface OtpChallengeResponse {
  ok: boolean;
  challengeId: string;
  expiresInSec: number;
  maskedEmail: string;
  deliveredVia: 'otp-emailjs-server' | 'otp-smtp' | 'brevo' | 'resend' | 'test';
}
