export function isStaticDemoAddressId(addressId) {
  return String(addressId || "").startsWith("addr-");
}
