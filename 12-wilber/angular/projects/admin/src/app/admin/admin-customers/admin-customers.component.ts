import { Component, OnInit, OnDestroy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subject, Subscription, debounceTime, firstValueFrom } from 'rxjs';
import * as XLSX from 'xlsx';
import { AdminApi, NewCustomer } from '../../core/admin-api';
import { SessionService } from '@shared/core/session.service';
import { MoneyPipe } from '@shared/core/money.pipe';
import { apiErrorMessage } from '@shared/core/api.interceptor';
import { Address, Order, ORDER_STATUS_LABEL, OrderStatus, PAYMENT_STATUS_LABEL, PaymentStatus, User } from '@shared/core/models';
import { ToasterService } from '@shared/ui/toaster.service';
import { ToastType } from '@shared/ui/toaster';

export interface CustomerDetail extends User {
  addresses: Address[];
  orders: Order[];
}

type SortField = 'name' | 'email' | 'createdAt' | 'lastLoginAt';

@Component({
  selector: 'app-admin-customers',
  standalone: true,
  imports: [CommonModule, FormsModule, MoneyPipe],
  templateUrl: './admin-customers.component.html',
  styleUrl: './admin-customers.component.scss'
})
export class AdminCustomersComponent implements OnInit, OnDestroy {
  private readonly api = inject(AdminApi);
  private readonly session = inject(SessionService);
  private readonly toaster = inject(ToasterService);
  private readonly router = inject(Router);

  customers: User[] = [];
  nextCursor: string | null = null;
  isLoading = false;
  isLoadingMore = false;
  error = '';

  searchTerm = '';
  selectedStatus = '';
  sortField: SortField = 'createdAt';
  sortDirection: 'asc' | 'desc' = 'desc';

  /** Customer whose details panel is open. */
  selected: CustomerDetail | null = null;
  loadingDetailId: string | null = null;

  /** '' = all, 'RETAIL', 'BULK' */
  selectedType = '';

  /** "Add customer" form (inline card). */
  showAddForm = false;
  withAddress = false;
  saving = false;
  form = AdminCustomersComponent.emptyForm();

  /** Spreadsheet import. */
  importing = false;
  importDone = 0;
  importTotal = 0;
  importResult: { added: number; existing: number; failed: { row: number; phone: string; error: string }[] } | null = null;
  static readonly MAX_IMPORT_ROWS = 1000;

  private readonly search$ = new Subject<void>();
  private subscriptions: Subscription[] = [];

  ngOnInit(): void {
    this.subscriptions.push(this.search$.pipe(debounceTime(350)).subscribe(() => this.loadCustomers()));
    this.loadCustomers();
  }

  ngOnDestroy(): void {
    this.subscriptions.forEach(s => s.unsubscribe());
  }

  loadCustomers(): void {
    this.isLoading = true;
    this.error = '';
    this.api.admin.customers({ q: this.searchTerm.trim(), size: 100 }).subscribe({
      next: page => {
        this.customers = page.items;
        this.nextCursor = page.nextCursor ?? null;
        this.isLoading = false;
      },
      error: err => {
        this.error = apiErrorMessage(err, 'Could not load customers.');
        this.customers = [];
        this.isLoading = false;
      }
    });
  }

  loadMore(): void {
    if (!this.nextCursor || this.isLoadingMore) return;
    this.isLoadingMore = true;
    this.api.admin.customers({ q: this.searchTerm.trim(), size: 100, cursor: this.nextCursor }).subscribe({
      next: page => {
        this.customers.push(...page.items);
        this.nextCursor = page.nextCursor ?? null;
        this.isLoadingMore = false;
      },
      error: err => {
        this.toaster.showToast(apiErrorMessage(err), ToastType.Error, 4000);
        this.isLoadingMore = false;
      }
    });
  }

  onSearchInput(): void {
    this.search$.next();
  }

  clearFilters(): void {
    this.searchTerm = '';
    this.selectedStatus = '';
    this.selectedType = '';
    this.loadCustomers();
  }

  refreshCustomers(): void {
    this.loadCustomers();
  }

  /** Loaded customers after the status filter and sort. */
  get visibleCustomers(): User[] {
    const list = this.customers.filter(c => (!this.selectedStatus || c.status === this.selectedStatus)
      && (!this.selectedType || (c.customerType ?? 'RETAIL') === this.selectedType));
    const dir = this.sortDirection === 'asc' ? 1 : -1;
    const f = this.sortField;
    return list.sort((a, b) => String(a[f] ?? '').toLowerCase().localeCompare(String(b[f] ?? '').toLowerCase()) * dir);
  }

  sortBy(field: SortField): void {
    if (this.sortField === field) this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    else {
      this.sortField = field;
      this.sortDirection = 'asc';
    }
  }

  getSortIcon(field: SortField): string {
    if (this.sortField !== field) return 'fas fa-sort text-muted';
    return this.sortDirection === 'asc' ? 'fas fa-sort-up' : 'fas fa-sort-down';
  }

  countByStatus(status: string): number {
    return this.customers.filter(c => c.status === status).length;
  }

  activeLast30Days(): number {
    const since = Date.now() - 30 * 24 * 3600 * 1000;
    return this.customers.filter(c => c.lastLoginAt && new Date(c.lastLoginAt).getTime() >= since).length;
  }

  // ---------- details ----------

  viewCustomerDetails(customer: User): void {
    if (this.selected?.id === customer.id) {
      this.selected = null;
      return;
    }
    this.loadingDetailId = customer.id;
    this.api.admin.customer(customer.id).subscribe({
      next: (d: CustomerDetail) => {
        this.selected = { ...d, addresses: d.addresses || [], orders: d.orders || [] };
        this.loadingDetailId = null;
      },
      error: err => {
        this.loadingDetailId = null;
        this.toaster.showToast(apiErrorMessage(err, 'Could not load customer details.'), ToastType.Error, 4000);
      }
    });
  }

  closeDetails(): void {
    this.selected = null;
  }

  lifetimeValuePaise(d: CustomerDetail): number {
    return d.orders
      .filter(o => o.status !== 'CANCELLED' && o.status !== 'PENDING_PAYMENT' && o.status !== 'RETURNED')
      .reduce((a, o) => a + o.totalPaise, 0);
  }

  openOrder(id: string): void {
    this.router.navigate(['/'], { queryParams: { section: 'orders', order: id } });
  }

  /** Blocking needs the manage_users permission on the server. */
  canChangeStatus(): boolean {
    return this.session.can('manage_users');
  }

  toggleCustomerStatus(customer: User): void {
    const next = customer.status === 'BLOCKED' ? 'ACTIVE' : 'BLOCKED';
    if (next === 'BLOCKED' && !confirm(`Block ${customer.name || customer.phone}? They will be logged out and cannot sign in.`)) return;
    this.api.admin.setUserStatus(customer.id, next).subscribe({
      next: u => {
        Object.assign(customer, u);
        if (this.selected?.id === u.id) this.selected = { ...this.selected, ...u };
        this.toaster.showToast(`Customer ${next === 'BLOCKED' ? 'blocked' : 'unblocked'}`, ToastType.Success, 3000);
      },
      error: err => this.toaster.showToast(apiErrorMessage(err, 'Could not change status.'), ToastType.Error, 4000)
    });
  }

  // ---------- add customer ----------

  private static emptyForm() {
    return {
      phone: '', name: '', email: '', company: '', customerType: 'RETAIL' as 'RETAIL' | 'BULK',
      line1: '', line2: '', city: '', state: '', pincode: '', gstin: ''
    };
  }

  /** Staff adding customers is part of viewing them (same "customers" permission on the server). */
  openAddForm(type: 'RETAIL' | 'BULK' = 'RETAIL'): void {
    this.form = AdminCustomersComponent.emptyForm();
    this.form.customerType = type;
    this.withAddress = type === 'BULK';
    this.showAddForm = true;
    this.importResult = null;
  }

  cancelAdd(): void {
    this.showAddForm = false;
  }

  /** Builds the request body from form fields or a spreadsheet row; the address is sent only if any part of it is filled. */
  private static body(f: ReturnType<typeof AdminCustomersComponent.emptyForm>, withAddress: boolean): NewCustomer {
    const t = (v: unknown) => String(v ?? '').trim();
    const body: NewCustomer = {
      phone: t(f.phone),
      name: t(f.name) || undefined,
      email: t(f.email) || undefined,
      company: t(f.company) || undefined,
      customerType: f.customerType
    };
    if (withAddress && [f.line1, f.line2, f.city, f.state, f.pincode, f.gstin].some(v => t(v))) {
      body.address = { line1: t(f.line1), line2: t(f.line2) || undefined, city: t(f.city), state: t(f.state),
        pincode: t(f.pincode), gstin: t(f.gstin) || undefined };
    }
    return body;
  }

  saveCustomer(): void {
    const body = AdminCustomersComponent.body(this.form, this.withAddress);
    if (!body.phone) {
      this.toaster.showToast('Mobile number is required', ToastType.Warn, 3000);
      return;
    }
    if (!body.name && !body.company) {
      this.toaster.showToast('Enter a name or a company name', ToastType.Warn, 3000);
      return;
    }
    this.saving = true;
    this.api.admin.addCustomer(body).subscribe({
      next: c => {
        this.saving = false;
        this.showAddForm = false;
        this.toaster.showToast(c.existing
          ? `${c.phone} is already a customer — kept their details, filled in anything that was blank`
          : `Customer ${c.name || c.company || c.phone} added`, ToastType.Success, 4000);
        this.searchTerm = '';
        this.loadCustomers();
      },
      error: err => {
        this.saving = false;
        this.toaster.showToast(apiErrorMessage(err, 'Could not add the customer'), ToastType.Error, 5000);
      }
    });
  }

  // ---------- spreadsheet import ----------

  private static readonly IMPORT_COLUMNS = ['Mobile', 'Name', 'Email', 'Company', 'Type', 'Address', 'Address 2', 'City', 'State', 'Pincode', 'GSTIN'];

  downloadTemplate(): void {
    const ws = XLSX.utils.aoa_to_sheet([
      AdminCustomersComponent.IMPORT_COLUMNS,
      ['9876543210', 'Ravi Kumar', 'ravi@example.com', 'Ravi Tile Works', 'Bulk', '12 MG Road', 'Near Metro', 'Bengaluru', 'Karnataka', '560001', '29ABCDE1234F1Z5']
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Customers');
    XLSX.writeFile(wb, 'customer-import-template.xlsx');
  }

  /** Reads the first sheet and adds each row in turn. Rows whose mobile already exists are left as they are. */
  async onImportFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.importing) return;

    let rows: Record<string, unknown>[];
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
    } catch {
      this.toaster.showToast('Could not read that file. Use the template (.xlsx or .csv).', ToastType.Error, 5000);
      return;
    }
    // match headers loosely: "Mobile" / "Phone" / "mobile number", "GST" / "GSTIN", "Pin code" ...
    // exact heading first ("Address" ≠ "Address 2"), then a heading that starts with the name ("Mobile Number")
    const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '');
    const pick = (r: Record<string, unknown>, ...names: string[]) => {
      const keys = Object.keys(r);
      const k = keys.find(k => names.includes(norm(k))) ?? keys.find(k => names.some(n => norm(k).startsWith(n) && !/\d$/.test(norm(k))));
      return k === undefined ? '' : String(r[k] ?? '').trim();
    };
    const parsed = rows
      .map((r, i) => ({ row: i + 2, f: {
        phone: pick(r, 'mobile', 'phone'),
        name: pick(r, 'name', 'customername'),
        email: pick(r, 'email'),
        company: pick(r, 'company', 'business', 'firm'),
        customerType: (/bulk|trade|dealer|b2b/i.test(pick(r, 'type', 'customertype')) ? 'BULK' : 'RETAIL') as 'RETAIL' | 'BULK',
        line1: pick(r, 'address', 'address1', 'addressline1'),
        line2: pick(r, 'address2', 'addressline2'),
        city: pick(r, 'city'),
        state: pick(r, 'state'),
        pincode: pick(r, 'pincode', 'pin', 'zip'),
        gstin: pick(r, 'gstin', 'gst')
      } }))
      .filter(x => Object.entries(x.f).some(([k, v]) => k !== 'customerType' && v));

    if (!parsed.length) {
      this.toaster.showToast('No rows found. The first row must be the column headings (see the template).', ToastType.Warn, 5000);
      return;
    }
    if (parsed.length > AdminCustomersComponent.MAX_IMPORT_ROWS) {
      this.toaster.showToast(`Too many rows (${parsed.length}). Import at most ${AdminCustomersComponent.MAX_IMPORT_ROWS} at a time.`, ToastType.Warn, 5000);
      return;
    }
    if (!confirm(`Add ${parsed.length} customer(s) from "${file.name}"? Existing mobile numbers are skipped (their details are kept).`)) return;

    this.showAddForm = false;
    this.importing = true;
    this.importDone = 0;
    this.importTotal = parsed.length;
    const result = { added: 0, existing: 0, failed: [] as { row: number; phone: string; error: string }[] };
    for (const x of parsed) {
      try {
        const c = await firstValueFrom(this.api.admin.addCustomer(AdminCustomersComponent.body(x.f as any, true)));
        if (c.existing) result.existing++; else result.added++;
      } catch (err) {
        result.failed.push({ row: x.row, phone: x.f.phone, error: apiErrorMessage(err, 'Failed') });
      }
      this.importDone++;
    }
    this.importing = false;
    this.importResult = result;
    this.toaster.showToast(`Import finished: ${result.added} added, ${result.existing} already existed, ${result.failed.length} failed`,
      result.failed.length ? ToastType.Warn : ToastType.Success, 5000);
    this.loadCustomers();
  }

  // ---------- helpers ----------

  formatAddress(a: Address): string {
    return [a.line1, a.line2, a.landmark, a.city, a.state, a.pincode].filter(Boolean).join(', ');
  }

  statusLabel(s: OrderStatus): string {
    return ORDER_STATUS_LABEL[s] ?? s;
  }

  paymentLabel(s: PaymentStatus): string {
    return PAYMENT_STATUS_LABEL[s] ?? s;
  }

  exportCustomers(): void {
    const list = this.visibleCustomers;
    if (list.length === 0) {
      this.toaster.showToast('No customers to export', ToastType.Info, 3000);
      return;
    }
    const ws = XLSX.utils.json_to_sheet(list.map(c => ({
      'ID': c.id,
      'Name': c.name ?? '',
      'Phone': c.phone,
      'Email': c.email ?? '',
      'Company': c.company ?? '',
      'Type': c.customerType === 'BULK' ? 'Bulk' : 'Retail',
      'Status': c.status,
      'Registered': c.createdAt ? new Date(c.createdAt).toLocaleString('en-IN') : '',
      'Last Login': c.lastLoginAt ? new Date(c.lastLoginAt).toLocaleString('en-IN') : '',
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Customers');
    XLSX.writeFile(wb, `customers-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }
}
