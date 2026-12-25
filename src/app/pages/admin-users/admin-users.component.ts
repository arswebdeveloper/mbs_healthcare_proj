import {
  Component,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../services/auth.service';
import { AdminAccessUser } from '../../models/mbs.models';
import { evaluatePasswordPolicy } from '../../utils/password-policy';

function createRandomStrongPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const nums = '23456789';
  const special = '@#$%&*!';
  const all = upper + lower + nums + special;
  const pick = (pool: string): string => {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    return pool[arr[0] % pool.length];
  };
  const chars = [pick(upper), pick(lower), pick(nums), pick(special)];
  while (chars.length < length) {
    chars.push(pick(all));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    const j = arr[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

@Component({
  selector: 'app-admin-users',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin-users.component.html',
  styleUrl: './admin-users.component.scss',
})
export class AdminUsersComponent implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);

  readonly users = signal<AdminAccessUser[]>([]);
  readonly loading = signal(false);
  readonly errorMessage = signal('');
  readonly toastMessage = signal('');

  readonly showInitialPassword = signal(false);
  readonly newUserPasswordSignal = signal('');
  readonly newUserPolicy = computed(() =>
    evaluatePasswordPolicy(this.newUserPasswordSignal())
  );

  // Admin reset-password modal for a specific user
  readonly resetTarget = signal<AdminAccessUser | null>(null);
  readonly resetPasswordSignal = signal('');
  readonly showResetPassword = signal(false);
  readonly resetPolicy = computed(() =>
    evaluatePasswordPolicy(this.resetPasswordSignal())
  );

  // Edit user modal (username & role)
  readonly editTarget = signal<AdminAccessUser | null>(null);
  readonly editName = signal('');
  readonly editRole = signal('Admin');

  newUser = {
    name: '',
    email: '',
    role: 'Admin',
    hasAccess: true,
  };

  ngOnInit(): void {
    void this.loadUsers();
  }

  async loadUsers(): Promise<void> {
    this.loading.set(true);
    this.errorMessage.set('');
    try {
      const list = await this.auth.listAccessUsers();
      this.users.set(list);
    } catch (err) {
      this.errorMessage.set(
        err instanceof Error ? err.message : 'Failed to load admin users.'
      );
    } finally {
      this.loading.set(false);
    }
  }

  async onAddUser(): Promise<void> {
    if (!this.newUserPolicy().valid) {
      this.errorMessage.set(
        'Initial password must meet the standard password policy (8+ chars, upper, lower, number, special).'
      );
      return;
    }

    this.errorMessage.set('');
    this.loading.set(true);
    try {
      const created = await this.auth.addAccessUser({
        ...this.newUser,
        password: this.newUserPasswordSignal(),
      });
      this.users.update((list) => [...list, created]);
      this.newUser = {
        name: '',
        email: '',
        role: 'Admin',
        hasAccess: true,
      };
      this.newUserPasswordSignal.set('');
      this.showToast(
        `Added ${created.email}. They can now sign in and update their password inside the Admin Portal.`
      );
    } catch (err) {
      this.errorMessage.set(
        err instanceof Error ? err.message : 'Failed to add user.'
      );
    } finally {
      this.loading.set(false);
    }
  }

  async onToggleAccess(user: AdminAccessUser): Promise<void> {
    this.errorMessage.set('');
    try {
      const updated = await this.auth.toggleUserAccess(user.id);
      this.users.update((list) =>
        list.map((u) => (u.id === updated.id ? updated : u))
      );
      this.showToast(
        `${updated.email} is now ${updated.hasAccess ? 'Active (Access Granted)' : 'Deactivated (Access Denied)'}.`
      );
    } catch (err) {
      this.errorMessage.set(
        err instanceof Error ? err.message : 'Unable to update access.'
      );
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.editTarget()) {
      this.closeEditModal();
    }
    if (this.resetTarget()) {
      this.closeResetModal();
    }
  }

  ngOnDestroy(): void {
    if (typeof document !== 'undefined') {
      document.body.style.overflow = '';
    }
  }

  generateInitialPassword(): void {
    this.newUserPasswordSignal.set(createRandomStrongPassword());
    this.showInitialPassword.set(true);
  }

  generateResetPassword(): void {
    this.resetPasswordSignal.set(createRandomStrongPassword());
    this.showResetPassword.set(true);
  }

  openEditModal(user: AdminAccessUser): void {
    this.editTarget.set(user);
    this.editName.set(user.name);
    this.editRole.set(user.role || 'Admin');
    if (typeof document !== 'undefined') {
      document.body.style.overflow = 'hidden';
    }
  }

  closeEditModal(): void {
    this.editTarget.set(null);
    if (typeof document !== 'undefined') {
      document.body.style.overflow = '';
    }
  }

  async confirmEditUser(): Promise<void> {
    const target = this.editTarget();
    if (!target) return;
    const cleanName = this.editName().trim();
    const cleanRole = this.editRole().trim() || 'Admin';
    if (!cleanName) {
      this.errorMessage.set('Username / Full Name is required.');
      return;
    }

    this.errorMessage.set('');
    try {
      const updated = await this.auth.updateAccessUser(target.id, {
        name: cleanName,
        role: cleanRole,
      });
      this.users.update((list) =>
        list.map((u) => (u.id === updated.id ? updated : u))
      );
      this.closeEditModal();
      this.showToast(`Updated ${updated.name} (${updated.role}).`);
    } catch (err) {
      this.errorMessage.set(
        err instanceof Error ? err.message : 'Unable to update user details.'
      );
    }
  }

  openResetModal(user: AdminAccessUser): void {
    this.resetTarget.set(user);
    this.resetPasswordSignal.set('');
    this.showResetPassword.set(false);
    if (typeof document !== 'undefined') {
      document.body.style.overflow = 'hidden';
    }
  }

  closeResetModal(): void {
    this.resetTarget.set(null);
    if (typeof document !== 'undefined') {
      document.body.style.overflow = '';
    }
  }

  async confirmAdminResetPassword(): Promise<void> {
    const target = this.resetTarget();
    if (!target) return;
    if (!this.resetPolicy().valid) {
      this.errorMessage.set('Password must satisfy the standard password policy.');
      return;
    }

    this.errorMessage.set('');
    try {
      await this.auth.adminResetUserPassword(
        target.id,
        this.resetPasswordSignal()
      );
      this.closeResetModal();
      this.showToast(`Password updated for ${target.email}.`);
    } catch (err) {
      this.errorMessage.set(
        err instanceof Error ? err.message : 'Unable to reset password.'
      );
    }
  }

  async onRemoveUser(user: AdminAccessUser): Promise<void> {
    if (
      !confirm(
        `Remove "${user.email}" from the Admin Portal access list? They will no longer be able to log in.`
      )
    ) {
      return;
    }
    this.errorMessage.set('');
    try {
      await this.auth.removeAccessUser(user.id);
      this.users.update((list) => list.filter((u) => u.id !== user.id));
      this.showToast(`Removed ${user.email} from Admin Portal access.`);
    } catch (err) {
      this.errorMessage.set(
        err instanceof Error ? err.message : 'Unable to remove user.'
      );
    }
  }

  private showToast(msg: string): void {
    this.toastMessage.set(msg);
    setTimeout(() => {
      if (this.toastMessage() === msg) this.toastMessage.set('');
    }, 3500);
  }
}
