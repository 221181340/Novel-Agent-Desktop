import { redirect } from "next/navigation";

export default function ShortContinuationPage() {
  redirect("/novels?section=short-continuation");
}
