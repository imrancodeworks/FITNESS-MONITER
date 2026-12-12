import { ConfirmSubmit } from "@/frontend/components/ui/Confirm";
import { prisma } from "@/backend/prisma";
import { connection } from "next/server";
import { 
  updateAdmissionFee, 
  updatePaymentSettings, 
  addMembershipPlan,
  updateFeatureSettings,
  updateDiscountCap,
  updateRenewalSettings,
  updateRetentionTemplates,
  updateGrowthSettings,
  updatePayrollSettings
} from "@/backend/actions/settings";
import { Save, Plus, MessageSquare, Share2, Camera, Star } from "lucide-react";
import EditablePlanRow from "@/frontend/components/EditablePlanRow";
import GymProfileForm from "@/frontend/components/settings/GymProfileForm";
import RateCardQrPoster from "@/frontend/components/RateCardQrPoster";
import { getCurrentGym } from "@/backend/gym";
import { requirePageCapability } from "@/backend/auth-guard";
import { getGymSettings } from "@/backend/gym-settings";
import { DEFAULT_TEMPLATES } from "@/backend/retention";
import Link from "next/link";
import { ENTERPRISE_FEATURES, FEATURE_LABELS, GROWTH_PRO_FEATURES, resolveEntitledFeatures, type FeatureFlag } from "@/shared/plan-catalog";


export default async function SettingsPage() {
  await connection();
  await requirePageCapability("settings.manage");
  const gym = await getCurrentGym();

  const [settings, plans] = await Promise.all([
    getGymSettings(gym.id),
    prisma.membershipPlan.findMany({ where: { gymId: gym.id }, orderBy: { durationMonths: 'asc' }, take: 100 })
  ]);
  const entitledFeatures = resolveEntitledFeatures(gym.planTier, gym.featureOverridesJson);
  const featureGroups: Array<{ title: string; keys: readonly FeatureFlag[] }> = [
    { title: "Starter", keys: ["leads_board"] },
    { title: "Growth Pro", keys: GROWTH_PRO_FEATURES.filter((key) => key !== "leads_board") },
    { title: "Enterprise", keys: ENTERPRISE_FEATURES },
  ];
  
  return (
    <div className="space-y-8 max-w-5xl mx-auto">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <p className="text-muted-foreground mt-2">Manage gym configuration, admission fees, and memberships.</p>
      </div>
      {settings.slot_booking === "true" && <Link prefetch={false} href="/settings/slots" className="inline-flex rounded-md border border-border px-4 py-2 text-sm hover:bg-zinc-800">Manage training slots</Link>}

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
              <ConfirmSubmit title="Save admission fee?" editLabel="Edit" okLabel="Yes, save" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4"><Save className="mr-2 h-4 w-4" /> Save Admission Fee</ConfirmSubmit>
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
              <ConfirmSubmit title="Save payment methods?" editLabel="Edit" okLabel="Yes, save" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4"><Save className="mr-2 h-4 w-4" /> Save Payment Methods</ConfirmSubmit>
            </form>
          </section>

          {entitledFeatures.trainer_payroll && settings.trainer_payroll !== "false" && (
            <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
              <div className="p-6 border-b border-border/50">
                <h2 className="text-xl font-semibold">Payroll &amp; Bonus</h2>
              </div>
              <form action={updatePayrollSettings} className="p-6 space-y-4">
                <div className="space-y-2">
                  <label htmlFor="payrollBonusAmount" className="text-sm font-medium">Common monthly bonus per employee (₹)</label>
                  <input id="payrollBonusAmount" type="number" min="0" step="0.01" name="payrollBonusAmount" defaultValue={settings.payrollBonusAmount ?? "0"} className="w-full h-10 px-3 rounded-md border border-input bg-background text-sm" />
                  <p className="text-xs text-muted-foreground">Filled in for every trainer and staff member in Payroll. You can change it per person there.</p>
                </div>
                <div className="space-y-2">
                  <label htmlFor="payrollBonusLabel" className="text-sm font-medium">Bonus note</label>
                  <input id="payrollBonusLabel" name="payrollBonusLabel" maxLength={120} placeholder="Festival bonus, gratuity…" defaultValue={settings.payrollBonusLabel ?? ""} className="w-full h-10 px-3 rounded-md border border-input bg-background text-sm" />
                </div>
                <div className="space-y-2">
                  <label htmlFor="defaultPtCommissionPercent" className="text-sm font-medium">PT commission for new trainers (%)</label>
                  <input id="defaultPtCommissionPercent" type="number" min="0" max="100" step="0.5" name="defaultPtCommissionPercent" defaultValue={settings.defaultPtCommissionPercent ?? "20"} className="w-full h-10 px-3 rounded-md border border-input bg-background text-sm" />
                </div>
                <ConfirmSubmit title="Save payroll settings?" editLabel="Edit" okLabel="Yes, save" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4"><Save className="mr-2 h-4 w-4" /> Save Payroll Settings</ConfirmSubmit>
              </form>
            </section>
          )}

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
              <ConfirmSubmit title="Save discount cap?" editLabel="Edit" okLabel="Yes, save" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4"><Save className="mr-2 h-4 w-4" /> Save Discount Cap</ConfirmSubmit>
            </form>
          </section>

          <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
            <div className="p-6 border-b border-border/50">
              <h2 className="text-xl font-semibold">Early Renewal</h2>
            </div>
            <form action={updateRenewalSettings} className="p-6 space-y-4">
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" name="carryOverUnusedDays" value="true" defaultChecked={settings.carryOverUnusedDays === "true"} className="mt-0.5 h-4 w-4" />
                <span>
                  <span className="font-medium">Keep unused days when a renewal starts today</span>
                  <span className="block text-xs text-muted-foreground">On: days left on the running plan are added to the new one. Off: the new plan replaces them.</span>
                </span>
              </label>
              <ConfirmSubmit title="Save renewal setting?" editLabel="Edit" okLabel="Yes, save" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4"><Save className="mr-2 h-4 w-4" /> Save Renewal Setting</ConfirmSubmit>
            </form>
          </section>

          {/* Section 7: Per-Gym Feature Flags */}
          <section className="bg-card text-card-foreground border border-border rounded-xl shadow-sm">
            <div className="p-6 border-b border-border/50">
              <h2 className="text-xl font-semibold">Module Feature Flags</h2>
            </div>
            <form action={updateFeatureSettings} className="p-6 space-y-6">
              {featureGroups.map((group) => <fieldset key={group.title} className="space-y-3 rounded-xl border border-border p-4">
                <legend className="px-2 font-semibold">{group.title}</legend>
                {group.keys.map((key) => {
                  const inputName = key === "phone_masking" ? "mask_member_phones_for_staff" : key;
                  const override = gym.featureOverridesJson && typeof gym.featureOverridesJson === "object" && !Array.isArray(gym.featureOverridesJson) ? (gym.featureOverridesJson as Record<string, unknown>)[key] : undefined;
                  const setting = settings[inputName as keyof typeof settings];
                  const checked = key === "phone_masking" ? setting === "true" : ["instagram_roi", "biometric_sync", "mobile_fingerprint_checkin", "diet_plans", "beginner_onboarding", "micro_pos", "amenity_credits", "slot_booking"].includes(key) ? setting === "true" : setting !== "false" && setting !== "0" && setting !== "disabled";
                  const entitled = entitledFeatures[key];
                  return <div key={key} className="flex flex-wrap items-center gap-3">
                    <input type="checkbox" id={key} name={inputName} value="true" defaultChecked={checked} disabled={!entitled} className="h-4 w-4 rounded border-slate-600 text-brand-600 focus:ring-brand-600 disabled:opacity-50" />
                    <label htmlFor={key} className="text-sm font-medium">{FEATURE_LABELS[key]}</label>
                    {!entitled && <span className="rounded-full bg-[#FFC300]/10 px-2.5 py-1 text-xs font-semibold text-[#FFC300]">Locked — Upgrade to {group.title === "Growth Pro" ? "Growth Pro" : "Enterprise"}</span>}
                    {typeof override === "boolean" && <span className="rounded-full bg-[#DAF7A6]/10 px-2.5 py-1 text-xs font-semibold text-[#DAF7A6]">Admin Override</span>}
                  </div>;
                })}
              </fieldset>)}
              <ConfirmSubmit title="Save module switches?" editLabel="Edit" okLabel="Yes, save" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4"><Save className="mr-2 h-4 w-4" /> Save Module Flags</ConfirmSubmit>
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
          <div className="rounded-md border mb-6 overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm text-left">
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
            <ConfirmSubmit title="Add this membership plan?" editLabel="Edit" okLabel="Yes, save" className="w-full md:w-auto inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-slate-800 text-slate-100 hover:bg-slate-700 border border-slate-700 h-9 px-4"><Plus className="mr-2 h-4 w-4" /> Add Plan</ConfirmSubmit>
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

          <ConfirmSubmit title="Save these settings?" editLabel="Edit" okLabel="Yes, save" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4">
            <Save className="mr-2 h-4 w-4" /> Save WhatsApp Templates
          </ConfirmSubmit>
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

          <ConfirmSubmit title="Save these settings?" editLabel="Edit" okLabel="Yes, save" className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-10 px-4">
            <Save className="mr-2 h-4 w-4" /> Save Growth Settings
          </ConfirmSubmit>
        </form>
      </section>

      {/* Section 10: QR Poster Preview */}
      {gym.slug && <RateCardQrPoster gymName={gym.name} gymSlug={gym.slug} />}
    </div>
  );
}
