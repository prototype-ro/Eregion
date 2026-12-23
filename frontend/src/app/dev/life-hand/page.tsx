import { notFound } from "next/navigation";
import { LifeHandVariants } from "./LifeHandVariants";

export const metadata = { title: "Life and hand: three ways" };

/** A development page. It does not exist in a production build. */
export default function LifeHandPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <LifeHandVariants />;
}
