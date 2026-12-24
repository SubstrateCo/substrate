import type { getContact } from "@/api/contacts/requests";

type Address = Awaited<ReturnType<typeof getContact>>["addresses"][number];

export function contactAddressText(address: Partial<Address>) {
  return (
    address.formattedAddress?.trim() ||
    [
      address.streetAddress,
      address.extendedAddress,
      address.city,
      address.region,
      address.postalCode,
      address.countryCode,
    ]
      .filter(Boolean)
      .join(", ")
  );
}
