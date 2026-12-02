"use client";

import { useReportNavigation } from "@/components/shell/report-navigation";

/**
 * Typed fields that apply together, by their own submit button or Enter in one
 * of them. Like a SelectFilter's choice, they change only their own URL keys,
 * as typed, over the applied report (an empty field removes its key), so a draft
 * in another control neither travels with them nor blocks them. The fields and
 * the button stay in the report form, which a submission before scripts load
 * sends whole.
 */
export function TypedFilters({ children, ...props }: React.ComponentProps<"div">) {
  const { navigate } = useReportNavigation();
  function apply(event: React.SyntheticEvent<HTMLDivElement>) {
    event.preventDefault();
    const fields = [...event.currentTarget.querySelectorAll("input")].filter(
      (field) => field.name && field.type !== "hidden" && !field.disabled,
    );
    const invalid = fields.find((field) => !field.checkValidity());
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    navigate(Object.fromEntries(fields.map((field) => [field.name, field.value || null])));
  }
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- it hears its own fields' Enter and its button's click; they stay the controls
    <div
      {...props}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button")?.type === "submit") apply(event);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement)
          apply(event);
      }}
    >
      {children}
    </div>
  );
}
