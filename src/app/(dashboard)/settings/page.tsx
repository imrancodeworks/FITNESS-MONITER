import { prisma } from "@/lib/prisma";
import { connection } from "next/server";
import { 
  updateAdmissionFee, 
  updatePaymentSettings, 
  addMembershipPlan,
  updateFeatureSettings,
  updateDiscountCap,
  updateRetentionTemplates,
  updateGrowthSettings
} from "@/app/actions/settings";
import { Save, Plus, MessageSquare, Share2, Camera, Star } from "lucide-react";
import EditablePlanRow from "@/components/EditablePlanRow";
import GymProfileForm from "@/components/settings/GymProfileForm";
import RateCardQrPoster from "@/components/RateCardQrPoster";
import { getCurrentGym } from "@/lib/gym";
import { requirePageCapability } from "@/lib/auth-guard";
import { getGymSettings } from "@/lib/gym-settings";
import { DEFAULT_TEMPLATES } from "@/lib/retention";
import Link from "next/link";

export default async function SettingsPage() {
  await connection();
  await requirePageCapability("settings.manage");
  const gym = await getCurrentGym();

  const [settings, plans] = await Promise.all([
    getGymSettings(gym.id),
    prisma.membershipPlan.findMany({ where: { gymId: gym.id }, orderBy: { durationMonths: 'asc' } })
  ]);
  
  return (
    <div className="space-y-8 max-w-5xl mx-auto">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <p className="text-muted-foreground mt-2">Manage gym configuration, admission fees, and memberships.</p>
      </div>
      {settings.slot_booking === "true" && <Link href="/settings/slots" className="inline-flex rounded-md border border-border px-4 py-2 text-sm hover:bg-zinc-800">Manage training slots</Link>}

      <div className="grid gap-8 md:grid-cols-2">
        {/* Section 1 & 4: Gym Information & Expiry */}
        <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
          <div className="p-6 border-b border-border/50">
            <h2 className="text-xl font-semibold">Gym Profile</h2>
          </div>
          <GymProfileForm
            gym={{
              name: gym.name,
              phone: gym.phone ?? "",
              email: gym.email ?? "",
              address: gym.address ?? "",
              city: gym.city ?? "",
              state: gym.state ?? "",
              pincode: gym.pincode ?? "",
              gstin: gym.gstin ?? "",
              upiId: gym.upiId,
              upiMerchantName: gym.upiMerchantName,
            }}
            currency={settings.currency || "₹"}
            receiptFooter={settings.receiptFooter || `Thank you for choosing ${gym.name}!`}
            expiryWarningDays={settings.expiryWarningDays || "7"}
          />
        </section>

        <div className="space-y-8">
          {/* Section 2: Admission Fee */}
          <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
            <div className="p-6 border-b border-border/50">
              <h2 className="text-xl font-semibold">Admission Fee</h2>
            </div>
            <form action={updateAdmissionFee} className="p-6 space-y-4">
              <div className="flex items-center space-x-2">
                <input type="checkbox" id="admissionFeeEnabled" name="admissionFeeEnabled" value="true" defaultChecked={settings.admissionFeeEnabled === 'true'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                <label htmlFor="admissionFeeEnabled" className="text-sm font-medium">Enable one-time admission fee for new members</label>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium">Fee Amount</label>
                <input type="number" step="0.01" name="admissionFeeAmount" defaultValue={settings.admissionFeeAmount || "500"} className="w-full h-10 px-3 rounded-md border border-input bg-background text-sm" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium">Description</label>
                <input name="admissionFeeDescription" defaultValue={settings.admissionFeeDescription || "Registration & ID Card"} className="w-full h-10 px-3 rounded-md border border-input bg-background text-sm" />
              </div>
              <button type="submit" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4">
                <Save className="mr-2 h-4 w-4" /> Save Admission Fee
              </button>
            </form>
          </section>

          {/* Section 5: Payment Configuration */}
          <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
            <div className="p-6 border-b border-border/50">
              <h2 className="text-xl font-semibold">Payment Methods</h2>
            </div>
            <form action={updatePaymentSettings} className="p-6 space-y-4">
              <div className="space-y-3">
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="cash" name="paymentMethodCash" value="true" defaultChecked={settings.paymentMethodCash !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="cash" className="text-sm font-medium">Cash</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="upi" name="paymentMethodUPI" value="true" defaultChecked={settings.paymentMethodUPI !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="upi" className="text-sm font-medium">UPI / QR Code</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="bank" name="paymentMethodBank" value="true" defaultChecked={settings.paymentMethodBank !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="bank" className="text-sm font-medium">Bank Transfer</label>
                </div>
              </div>
              <button type="submit" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4">
                <Save className="mr-2 h-4 w-4" /> Save Payment Methods
              </button>
            </form>
          </section>

          {/* Section 6: Front-Desk Discount Cap */}
          <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
            <div className="p-6 border-b border-border/50">
              <h2 className="text-xl font-semibold">Front-Desk Discount Cap</h2>
            </div>
            <form action={updateDiscountCap} className="p-6 space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium">Max Discount Percent (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  name="maxFrontDeskDiscountPercent"
                  defaultValue={settings.maxFrontDeskDiscountPercent ?? ""}
                  placeholder="e.g. 10 (leave empty for unlimited)"
                  className="w-full h-10 px-3 rounded-md border border-input bg-background text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  Front Desk staff cannot grant discounts above this percentage. Managers and Owners remain unrestricted.
                </p>
              </div>
              <button type="submit" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4">
                <Save className="mr-2 h-4 w-4" /> Save Discount Cap
              </button>
            </form>
          </section>

          {/* Section 7: Per-Gym Feature Flags */}
          <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
            <div className="p-6 border-b border-border/50">
              <h2 className="text-xl font-semibold">Module Feature Flags</h2>
            </div>
            <form action={updateFeatureSettings} className="p-6 space-y-4">
              <div className="space-y-3">
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="multi_branch_hq" name="multi_branch_hq" value="true" defaultChecked={settings.multi_branch_hq !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="multi_branch_hq" className="text-sm font-medium">Multi-Branch HQ Dashboard</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="member_app_otp" name="member_app_otp" value="true" defaultChecked={settings.member_app_otp !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="member_app_otp" className="text-sm font-medium">Member App &amp; WhatsApp OTP</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="trainer_payroll" name="trainer_payroll" value="true" defaultChecked={settings.trainer_payroll !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="trainer_payroll" className="text-sm font-medium">Trainer Payroll &amp; Commissions</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="biometric_sync" name="biometric_sync" value="true" defaultChecked={settings.biometric_sync !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="biometric_sync" className="text-sm font-medium">Biometric Turnstile Sync (ADMS)</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="leads_board" name="leads_board" value="true" defaultChecked={settings.leads_board !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="leads_board" className="text-sm font-medium">Leads Kanban CRM Board</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="retention_radar" name="retention_radar" value="true" defaultChecked={settings.retention_radar !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="retention_radar" className="text-sm font-medium">Retention &amp; Revenue-Leak Radar</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="cash_drawer_close" name="cash_drawer_close" value="true" defaultChecked={settings.cash_drawer_close !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="cash_drawer_close" className="text-sm font-medium">Cash Drawer Shift Close</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="mask_member_phones_for_staff" name="mask_member_phones_for_staff" value="true" defaultChecked={settings.mask_member_phones_for_staff === 'true'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="mask_member_phones_for_staff" className="text-sm font-medium">Anti-Poaching: Mask Member Phones for Front Desk &amp; Trainers</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="mobile_fingerprint_checkin" name="mobile_fingerprint_checkin" value="true" defaultChecked={settings.mobile_fingerprint_checkin === 'true'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="mobile_fingerprint_checkin" className="text-sm font-medium">Mobile WebAuthn Fingerprint Check-In</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="public_rate_card" name="public_rate_card" value="true" defaultChecked={settings.public_rate_card !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="public_rate_card" className="text-sm font-medium">Public Digital Rate-Card &amp; QR Walk-In Lead Capture (/join/...)</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="referral_program" name="referral_program" value="true" defaultChecked={settings.referral_program !== 'false'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="referral_program" className="text-sm font-medium">Member Referral Program Tracker</label>
                </div>
                <div className="flex items-center space-x-2">
                  <input type="checkbox" id="instagram_roi" name="instagram_roi" value="true" defaultChecked={settings.instagram_roi === 'true'} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600" />
                  <label htmlFor="instagram_roi" className="text-sm font-medium">Instagram Post &amp; Reel ROI Attribution (/marketing/instagram)</label>
                </div>
                {([['diet_plans','Member Diet Plans'],['beginner_onboarding','First 30-Day Onboarding'],['micro_pos','Counter Micro-POS'],['amenity_credits','Amenity Credits'],['slot_booking','Slot Booking & Ladies-Only Access'],['profit_loss_erp','Monthly Profit & Loss ERP']] as const).map(([key,label])=><div key={key} className="flex items-center space-x-2"><input type="checkbox" id={key} name={key} value="true" defaultChecked={settings[key] === 'true' || (key === 'profit_loss_erp' && settings[key] !== 'false')} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600"/><label htmlFor={key} className="text-sm font-medium">{label}</label></div>)}
              </div>
              <button type="submit" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4">
                <Save className="mr-2 h-4 w-4" /> Save Module Flags
              </button>
            </form>
          </section>
        </div>
      </div>

      {/* Section 3: Membership Pricing & Duration */}
      <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
        <div className="p-6 border-b border-border/50 flex items-center justify-between">
          <h2 className="text-xl font-semibold">Membership Pricing & Duration</h2>
        </div>
        
        <div className="p-6">
          <div className="rounded-md border mb-6">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-muted-foreground uppercase bg-muted/50 border-b">
                <tr>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Duration</th>
                  <th className="px-4 py-3 font-medium">Price</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Toggle</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {plans.map((plan) => (
                  <EditablePlanRow key={plan.id} plan={plan} />
                ))}
              </tbody>
            </table>
          </div>

          <form action={addMembershipPlan} className="bg-muted/30 p-4 rounded-lg border border-border flex flex-col md:flex-row items-end gap-3">
            <div className="space-y-2 flex-1 w-full">
              <label className="text-xs font-medium">New Plan Name</label>
              <input name="name" required placeholder="e.g. 7-Day Tourist Pass / Quarterly" className="w-full h-9 px-3 rounded-md border border-input bg-background text-sm" />
            </div>
            <div className="space-y-2 w-full md:w-28">
              <label className="text-xs font-medium">Unit</label>
              <select name="durationUnit" className="w-full h-9 px-2 rounded-md border border-input bg-background text-sm">
                <option value="MONTHS">Months</option>
                <option value="DAYS">Days</option>
              </select>
            </div>
            <div className="space-y-2 w-full md:w-28">
              <label className="text-xs font-medium">Duration</label>
              <input type="number" name="duration" required min="1" placeholder="e.g. 7 or 1" className="w-full h-9 px-3 rounded-md border border-input bg-background text-sm" />
            </div>
            <div className="space-y-2 w-full md:w-32">
              <label className="text-xs font-medium">Price (₹)</label>
              <input type="number" name="fee" required min="0" step="0.01" placeholder="2500" className="w-full h-9 px-3 rounded-md border border-input bg-background text-sm" />
            </div>
            <input type="hidden" name="isActive" value="true" />
            <button type="submit" className="w-full md:w-auto inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-slate-800 text-slate-100 hover:bg-slate-700 border border-slate-700 h-9 px-4">
              <Plus className="mr-2 h-4 w-4" /> Add Plan
            </button>
          </form>
        </div>
      </section>

      {/* Section 8: Retention WhatsApp Templates */}
      <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
        <div className="p-6 border-b border-border/50">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-5 w-5 text-emerald-500" />
            <h2 className="text-xl font-semibold">Retention &amp; Win-Back WhatsApp Templates</h2>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Configure 1-click manual WhatsApp message templates used in the Retention Hub. Placeholders:{" "}
            <code className="text-brand-400 font-mono">{"{name}"}</code>,{" "}
            <code className="text-brand-400 font-mono">{"{gym_name}"}</code>,{" "}
            <code className="text-brand-400 font-mono">{"{days}"}</code>.
          </p>
        </div>

        <form action={updateRetentionTemplates} className="p-6 space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center justify-between">
                <span>3-Day Absence Radar (English)</span>
                <span className="text-xs text-muted-foreground">Default template</span>
              </label>
              <textarea
                name="retention_template_absence_en"
                rows={3}
                defaultValue={settings.retention_template_absence_en || DEFAULT_TEMPLATES.absence_en}
                className="w-full rounded-md border border-input bg-background p-3 text-sm focus:border-brand-500 focus:outline-none"
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center justify-between">
                <span>3-Day Absence Radar (Tamil - தமிழ்)</span>
                <span className="text-xs text-muted-foreground">Regional vernacular</span>
              </label>
              <textarea
                name="retention_template_absence_ta"
                rows={3}
                defaultValue={settings.retention_template_absence_ta || DEFAULT_TEMPLATES.absence_ta}
                className="w-full rounded-md border border-input bg-background p-3 text-sm focus:border-brand-500 focus:outline-none"
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center justify-between">
                <span>3-Day Absence Radar (Tanglish)</span>
                <span className="text-xs text-muted-foreground">Casual conversational</span>
              </label>
              <textarea
                name="retention_template_absence_tanglish"
                rows={3}
                defaultValue={settings.retention_template_absence_tanglish || DEFAULT_TEMPLATES.absence_tanglish}
                className="w-full rounded-md border border-input bg-background p-3 text-sm focus:border-brand-500 focus:outline-none"
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center justify-between">
                <span>Win-Back Offer (Expired Memberships)</span>
                <span className="text-xs text-muted-foreground">Re-activation offer</span>
              </label>
              <textarea
                name="retention_template_winback"
                rows={3}
                defaultValue={settings.retention_template_winback || DEFAULT_TEMPLATES.winback}
                className="w-full rounded-md border border-input bg-background p-3 text-sm focus:border-brand-500 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4"
          >
            <Save className="mr-2 h-4 w-4" /> Save WhatsApp Templates
          </button>
        </form>
      </section>

      {/* Section 9: Growth & Social Settings */}
      <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
        <div className="p-6 border-b border-border/50">
          <div className="flex items-center gap-2">
            <Share2 className="h-5 w-5 text-cyan-400" />
            <h2 className="text-xl font-semibold">Growth, Reviews &amp; Social Integration</h2>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Configure Google Review links and Instagram Graph API credentials for marketing attribution.
          </p>
        </div>
        <form action={updateGrowthSettings} className="p-6 space-y-5">
          <div className="space-y-2">
            <label htmlFor="googleReviewUrl" className="text-sm font-medium flex items-center gap-1.5">
              <Star className="h-4 w-4 text-amber-400" /> Google Review Place URL
            </label>
            <input
              id="googleReviewUrl"
              name="googleReviewUrl"
              type="url"
              defaultValue={settings.googleReviewUrl ?? ""}
              placeholder="https://g.page/r/.../review"
              className="w-full h-10 px-3 rounded-md border border-input bg-background text-sm"
            />
            <p className="text-xs text-muted-foreground">
              Direct link to your Google business review dialogue. Must start with <code className="text-brand-400 font-mono">https://</code>.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label htmlFor="instagramBusinessAccountId" className="text-sm font-medium flex items-center gap-1.5">
                <Camera className="h-4 w-4 text-pink-400" /> Instagram Business Account ID
              </label>
              <input
                id="instagramBusinessAccountId"
                name="instagramBusinessAccountId"
                type="text"
                defaultValue={settings.instagramBusinessAccountId ?? ""}
                placeholder="e.g. 17841400000000000"
                className="w-full h-10 px-3 rounded-md border border-input bg-background text-sm font-mono text-xs"
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="instagramAccessToken" className="text-sm font-medium">
                Instagram Graph API Access Token
              </label>
              <input
                id="instagramAccessToken"
                name="instagramAccessToken"
                type="password"
                placeholder={settings.instagramAccessToken ? "•••••••• (Token configured)" : "Paste user or system access token"}
                className="w-full h-10 px-3 rounded-md border border-input bg-background text-sm font-mono text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                Encrypted in database with AES-256-GCM. Never logged or exposed to client.
              </p>
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4"
          >
            <Save className="mr-2 h-4 w-4" /> Save Growth Settings
          </button>
        </form>
      </section>

      {/* Section 10: QR Poster Preview */}
      {gym.slug && <RateCardQrPoster gymName={gym.name} gymSlug={gym.slug} />}
    </div>
  );
}
