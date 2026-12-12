export function buildGoogleReviewWhatsAppLink(
  phone: string,
  memberName: string,
  gymName: string,
  googleReviewUrl: string
): string | null {
  if (!phone || typeof phone !== "string") return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  const national = digits.length === 10 ? `91${digits}` : digits.startsWith("91") ? digits : `91${digits}`;
  const first = memberName.split(/\s+/)[0] ?? memberName;
  const text = `Hi ${first}, thank you for training with us at ${gymName}! If you are enjoying your fitness journey with us, we'd appreciate your 5-star review on Google: ${googleReviewUrl} ⭐ Thank you for supporting our gym family!`;
  return `https://wa.me/${national}?text=${encodeURIComponent(text)}`;
}
