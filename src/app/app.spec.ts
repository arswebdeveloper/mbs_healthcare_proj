import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { routes } from './app.routes';
import { CryptoService } from './services/crypto.service';
import { ProductService } from './services/product.service';
import { AnalyticsService } from './services/analytics.service';
import { HomeComponent } from './pages/home/home.component';
import { SupplyChainAnimationComponent } from './components/supply-chain-animation/supply-chain-animation.component';
import { evaluatePasswordPolicy } from './utils/password-policy';
import { EMAILJS_CONFIG, OTP_EMAILJS_CONFIG } from './config/emailjs.config';
import { EmailJsService } from './services/emailjs.service';

describe('MBS Healthcare App & Security Tests', () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App, HomeComponent, SupplyChainAnimationComponent],
      providers: [provideRouter(routes)],
    }).compileComponents();
  });

  it('should create the root app', () => {
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should compute deterministic SHA-256 hex digests', async () => {
    const cryptoSvc = TestBed.inject(CryptoService);
    const h1 = await cryptoSvc.sha256Hex('123456');
    const h2 = await cryptoSvc.sha256Hex('123456');
    expect(h1).toBe(h2);
    expect(h1.length).toBe(64);
    expect(h1).not.toContain('123456');
  });

  it('should standardize all products to Ask Price and support CRUD + stock toggling', async () => {
    const ps = TestBed.inject(ProductService);
    const initialCount = ps.products().length;
    expect(initialCount).toBe(31);
    expect(ps.products().every((p) => p.price === null)).toBeTrue();
    expect(
      ps
        .products()
        .some((p) => p.name.includes('Sterile Gauze Swab') && p.name.includes('5 Pcs'))
    ).toBeTrue();

    const added = await ps.addProduct({
      name: 'Test Surgical Swab',
      category: 'Medical Gauze',
      price: 999,
      unit: 'Pack',
      description: 'Test description',
      specs: [{ label: 'Ply', value: '8 ply' }],
      features: ['Sterile'],
      images: ['data:image/png;base64,iVBORw0KGgo='],
      inStock: true,
    });

    expect(added.price).toBeNull();
    expect(ps.products().length).toBe(initialCount + 1);

    await ps.toggleStockStatus(added.id);
    expect(ps.products().find((p) => p.id === added.id)?.inStock).toBeFalse();

    await ps.updateProduct(added.id, { name: 'Updated Surgical Swab' });
    expect(ps.products().find((p) => p.id === added.id)?.name).toBe(
      'Updated Surgical Swab'
    );

    await ps.deleteProduct(added.id);
    expect(ps.products().length).toBe(initialCount);
  });

  it('should start analytics with zero dummy data and track real visits, interests, and mails', async () => {
    const analytics = TestBed.inject(AnalyticsService);
    expect(analytics.mails().length).toBe(0);
    expect(analytics.productInterests().length).toBe(0);
    expect(analytics.currentMonthMetric().visitorsCount).toBe(0);
    expect(analytics.currentMonthMetric().mailsCount).toBe(0);

    analytics.recordSiteVisit();
    analytics.recordProductInterest('prod-1', 'Absorbent Gauze Cloth', 'view');
    await analytics.recordIncomingMail({
      name: 'Apollo Store',
      phone: '+91 98200 11223',
      product: 'Absorbent Gauze Cloth',
      quantity: '50 Packs',
      message: 'Send quote',
      source: 'quote',
    });

    const cur = analytics.currentMonthMetric();
    expect(cur.visitorsCount).toBe(1);
    expect(cur.interestsCount).toBe(2);
    expect(cur.mailsCount).toBe(1);
    expect(analytics.mails().length).toBe(1);
  });

  it('should render WhatsApp icon only, hide hero supply chain button, hide header admin button, and show continuous animation', () => {
    const homeFix = TestBed.createComponent(HomeComponent);
    homeFix.detectChanges();
    const el = homeFix.nativeElement as HTMLElement;

    expect(el.textContent).not.toContain('Watch Supply Chain Video');
    expect(el.querySelector('header nav')?.textContent).not.toContain('Admin Portal');
    expect(el.querySelector('footer')?.textContent).toContain('Administrator Login');

    const waLink = el.querySelector('a.wa') as HTMLAnchorElement;
    expect(waLink).toBeTruthy();
    expect(waLink.textContent?.trim()).toBe('');
    expect(waLink.getAttribute('href')).toContain('917700981660');
    expect(waLink.querySelector('svg')).toBeTruthy();

    // Ensure clean studio cards (no artificial packet-frame border) & category showcase rendered
    expect(el.querySelectorAll('.card .packet-frame').length).toBe(0);
    expect(el.querySelectorAll('.cat-card').length).toBeGreaterThan(0);

    // Ensure hero renders animated clinical doctor treatment showcase without overlapping badges
    expect(el.querySelectorAll('.clinical-slide').length).toBe(3);
    expect(el.querySelectorAll('.float-badge').length).toBe(0);

    // Ensure #products does not start hidden with reveal-on-scroll blank gap
    const productsSec = el.querySelector('#products');
    expect(productsSec?.classList.contains('reveal-on-scroll')).toBeFalse();

    // Ensure Masina & Mahavir Jain client cards do not get the `.w` Why-card class
    const clientCards = Array.from(el.querySelectorAll('.ct'));
    expect(clientCards.length).toBeGreaterThan(0);
    expect(clientCards.every((c) => !c.classList.contains('w'))).toBeTrue();

    const animFix = TestBed.createComponent(SupplyChainAnimationComponent);
    animFix.detectChanges();
    const animEl = animFix.nativeElement as HTMLElement;
    expect(animEl.querySelector('.sc-topbar')).toBeNull();
    expect(animEl.querySelector('.sc-controls')).toBeNull();
  });

  it('should enforce standard password policy (8+ chars, upper, lower, number, special)', () => {
    expect(evaluatePasswordPolicy('MBS@yrs#26').valid).toBeTrue();
    expect(evaluatePasswordPolicy('Abc123!').valid).toBeFalse();
    expect(evaluatePasswordPolicy('lowercase1!').valid).toBeFalse();
    expect(evaluatePasswordPolicy('UPPERCASE1!').valid).toBeFalse();
    expect(evaluatePasswordPolicy('NoNumber!@').valid).toBeFalse();
    expect(evaluatePasswordPolicy('NoSpecial123').valid).toBeFalse();
  });

  it('should configure EmailJS service and template IDs accurately', () => {
    const svc = TestBed.inject(EmailJsService);
    expect(svc).toBeTruthy();
    expect(svc.isConfigured()).toBeTrue();
    expect(EMAILJS_CONFIG.serviceId).toBe('service_izginwn');
    expect(EMAILJS_CONFIG.contactUsTemplateId).toBe('template_gxpqe8e');
    expect(EMAILJS_CONFIG.autoReplyTemplateId).toBe('template_tvrpf9q');
    expect(EMAILJS_CONFIG.publicKey).toBe('j5EHdsHg80Hlj4p7P');
    expect(OTP_EMAILJS_CONFIG.serviceId).toBe('service_peehicg');
    expect(OTP_EMAILJS_CONFIG.templateId).toBe('template_3v7fzrw');
    expect(OTP_EMAILJS_CONFIG.publicKey).toBe('n1DGugUuBE7AXkToW');
    expect(OTP_EMAILJS_CONFIG.serviceId).not.toBe(EMAILJS_CONFIG.serviceId);
  });

  it('should render the standard enquiry confirmation pop-up when enquiryPopupOpen is true', () => {
    const homeFix = TestBed.createComponent(HomeComponent);
    const comp = homeFix.componentInstance;
    expect(comp.enquirySuccessMessage).toBe(
      'Thank you for contacting MBS Healthcare! Your enquiry has been submitted successfully. Our team will contact you shortly.'
    );
    expect(comp.enquiryPopupOpen()).toBeFalse();

    comp.enquiryPopupOpen.set(true);
    homeFix.detectChanges();
    const modal = (homeFix.nativeElement as HTMLElement).querySelector(
      '#enquiry-success-modal'
    );
    expect(modal).toBeTruthy();
    expect(modal?.textContent).toContain(
      'Thank you for contacting MBS Healthcare! Your enquiry has been submitted successfully. Our team will contact you shortly.'
    );
  });

  it('should render glassmorphism login page with clean Email ID label and no SHA pill/help note', async () => {
    const { AdminLoginComponent } = await import(
      './pages/admin-login/admin-login.component'
    );
    const fix = TestBed.createComponent(AdminLoginComponent);
    fix.detectChanges();
    const el = fix.nativeElement as HTMLElement;

    expect(el.querySelector('.glass-panel')).toBeTruthy();
    expect(el.textContent).not.toContain('SHA-256 Encrypted Authentication');
    expect(el.textContent).not.toContain(
      'Only active accounts authorized by the Super Admin'
    );
    expect(el.textContent).not.toContain(
      'Need portal access or a password reset?'
    );
    const emailInput = el.querySelector(
      'input[name="loginEmail"]'
    ) as HTMLInputElement;
    expect(emailInput).toBeTruthy();
    expect(emailInput.placeholder).toBe('Enter your valid email');
    expect(el.textContent).toContain('Forgot Password?');
  });

  it('should clear admin session automatically when leaving the Admin Portal', async () => {
    const { AuthService } = await import('./services/auth.service');
    const { AdminLayoutComponent } = await import(
      './pages/admin-layout/admin-layout.component'
    );
    sessionStorage.setItem(
      'mbs_admin_session_v2',
      JSON.stringify({
        csrfToken: 'csrf-test-123',
        user: {
          id: 'u1',
          name: 'Test Admin',
          email: 'admin@test.com',
          role: 'Admin',
        },
      })
    );
    const auth = TestBed.inject(AuthService);
    expect(auth.isLoggedIn()).toBeTrue();

    const layoutFix = TestBed.createComponent(AdminLayoutComponent);
    layoutFix.detectChanges();
    expect(
      (layoutFix.nativeElement as HTMLElement)
        .querySelector('main.content')
        ?.classList.contains('fade-enter')
    ).toBeFalse();
    layoutFix.destroy();

    expect(auth.isLoggedIn()).toBeFalse();
    expect(sessionStorage.getItem('mbs_admin_session_v2')).toBeNull();
  });

  it('should sanitize URLs, prevent open redirects, and generate random admin passwords without defaults', async () => {
    const {
      safeRedirectAdminPath,
      sanitizePhone,
      stripControlChars,
      buildSafeWhatsAppUrl,
      buildSafeMailtoUrl,
    } = await import('./utils/url-safety');
    const { AdminUsersComponent } = await import(
      './pages/admin-users/admin-users.component'
    );

    expect(safeRedirectAdminPath('https://evil.example')).toBe('/admin/dashboard');
    expect(safeRedirectAdminPath('//evil.example/admin')).toBe('/admin/dashboard');
    expect(safeRedirectAdminPath('/admin/products')).toBe('/admin/products');
    expect(sanitizePhone('+91 77009-81660<script>')).toBe('+91 77009-81660');
    expect(stripControlChars("Hi\r\nBcc: evil@x.com")).toBe('Hi Bcc: evil@x.com');

    const wa = buildSafeWhatsAppUrl('917700981660', 'Hello\r\nGauze\nEnquiry');
    expect(wa.startsWith('https://wa.me/917700981660?text=')).toBeTrue();
    expect(wa).not.toContain('%0D');
    expect(wa).not.toContain('%0A');

    const mail = buildSafeMailtoUrl('sales@example.com', 'Sub\r\nX', 'Body');
    expect(mail.startsWith('mailto:sales%40example.com?subject=')).toBeTrue();

    const usersFix = TestBed.createComponent(AdminUsersComponent);
    const comp = usersFix.componentInstance;
    expect(comp.newUserPasswordSignal()).toBe('');
    comp.generateInitialPassword();
    expect(comp.newUserPolicy().valid).toBeTrue();
  });

  it('should update hero intro copy and apply dynamic SEO metadata per route', async () => {
    const { SeoService } = await import('./services/seo.service');
    const homeFix = TestBed.createComponent(HomeComponent);
    homeFix.detectChanges();
    const text = (homeFix.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('Trusted Manufacturer & Exporter of Surgical Dressings in Mumbai');
    expect(text).toContain('manufactured from Sch F-II absorbent gauze.');
    expect(text).not.toContain('with strict quality inspection before every dispatch.');

    const seo = TestBed.inject(SeoService);
    seo.applyForRoute('/admin/login');
    expect(document.title).toBe('Administrator Login | MBS Healthcare');
    expect(
      document
        .querySelector('meta[name="robots"]')
        ?.getAttribute('content')
    ).toBe('noindex, nofollow');

    seo.applyForRoute('/');
    expect(document.title).toBe('MBS Healthcare | Healthcare Products & Solutions');
    expect(
      document
        .querySelector('meta[name="robots"]')
        ?.getAttribute('content')
    ).toContain('index, follow');

    const { ThemeService } = await import('./services/theme.service');
    const themeSvc = TestBed.inject(ThemeService);
    expect(themeSvc.theme()).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    const el = homeFix.nativeElement as HTMLElement;
    expect(el.querySelector('.theme-toggle-btn')).toBeNull();
    const arsLink = el.querySelector(
      'footer .dev-credit a'
    ) as HTMLAnchorElement;
    expect(arsLink).toBeTruthy();
    expect(arsLink.textContent?.trim()).toBe('ARS Tech Team');
    expect(arsLink.getAttribute('href')).toBe(
      'https://aslam-shaikh-portfolio.web.app'
    );
    expect(arsLink.getAttribute('rel')).toContain('noopener noreferrer');

    const { TranslateService } = await import('./services/translate.service');
    const tr = TestBed.inject(TranslateService);
    expect(tr.languages.some((l) => l.code === 'hi' && l.label === 'Hindi')).toBeTrue();
    expect(tr.languages.some((l) => l.code === 'ar' && l.label === 'Arabic')).toBeTrue();
    expect(tr.hasComboOption('hi')).toBeFalse();
    const langBtn = el.querySelector('.lang-btn') as HTMLButtonElement;
    expect(langBtn).toBeTruthy();
    langBtn.click();
    homeFix.detectChanges();
    expect(el.querySelectorAll('.lang-item').length).toBeGreaterThanOrEqual(20);
  });
});
