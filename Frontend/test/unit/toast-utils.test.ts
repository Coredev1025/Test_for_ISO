import { describe, it, expect, vi, beforeEach } from "vitest";

const { showToast, hideToast, ToastifyMock } = vi.hoisted(() => {
  const showToast = vi.fn();
  const hideToast = vi.fn();
  const toastInstance = { showToast, hideToast };
  const ToastifyMock = vi.fn(() => toastInstance);
  return { showToast, hideToast, ToastifyMock };
});

vi.mock("toastify-js", () => ({
  default: ToastifyMock,
}));

import {
  showSuccessToast,
  showErrorToast,
  showInfoToast,
  showWarningToast,
  showLoadingToast,
  dismissToast,
  dismissAllToasts,
  showFetchSuccessToast,
  showFetchErrorToast,
  showSaveSuccessToast,
  showSaveErrorToast,
  showUpdateSuccessToast,
  showUpdateErrorToast,
  showDeleteSuccessToast,
  showDeleteErrorToast,
} from "@/lib/toast-utils";

const lastOptions = () =>
  ToastifyMock.mock.calls[ToastifyMock.mock.calls.length - 1][0] as Record<
    string,
    unknown
  >;

const lastText = () => (lastOptions().node as HTMLElement).textContent ?? "";

let uniqueCounter = 0;
const uniqueSuffix = () => `${++uniqueCounter}`;

describe("toast-utils basic toasts", () => {
  beforeEach(() => {
    ToastifyMock.mockClear();
    showToast.mockClear();
    hideToast.mockClear();
  });

  it("showSuccessToast renders the message with default duration 4000", () => {
    showSuccessToast("Saved!");
    expect(ToastifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ duration: 4000 })
    );
    expect(lastText()).toContain("Saved!");
    expect(showToast).toHaveBeenCalled();
  });

  it("showErrorToast uses 6000ms by default", () => {
    showErrorToast("Failed!");
    expect(ToastifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ duration: 6000 })
    );
  });

  it("showInfoToast supports a custom description and duration", () => {
    showInfoToast("Heads up", { description: "x", duration: 2000 });
    expect(ToastifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ duration: 2000 })
    );
    const text = lastText();
    expect(text).toContain("Heads up");
    expect(text).toContain("x");
  });

  it("showWarningToast uses 5000ms by default", () => {
    showWarningToast("Careful!");
    expect(ToastifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ duration: 5000 })
    );
  });

  it("ignores empty messages (logs warning, does not show toast)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    showSuccessToast("");
    showErrorToast("   ");
    showInfoToast("");
    showWarningToast("");
    expect(ToastifyMock).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("dedupes the same message within the 2-second window", () => {
    showSuccessToast(`Dedupe ${uniqueSuffix()}`);
    showSuccessToast(`Dedupe ${uniqueSuffix()}`); // different message — should call again
    expect(ToastifyMock).toHaveBeenCalledTimes(2);

    const msg = "Same exact message";
    showSuccessToast(msg);
    showSuccessToast(msg);
    showSuccessToast(msg);
    // First call goes through, next two are deduped
    expect(ToastifyMock).toHaveBeenCalledTimes(3);
  });
});

describe("loading + dismiss toasts", () => {
  beforeEach(() => {
    ToastifyMock.mockClear();
    showToast.mockClear();
    hideToast.mockClear();
  });

  it("showLoadingToast shows a persistent toast (duration -1)", () => {
    showLoadingToast("Loading…");
    expect(ToastifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ duration: -1 })
    );
    expect(lastText()).toContain("Loading…");
  });

  it("dismissToast hides the toast for the returned id", () => {
    const id = showLoadingToast("Working…") as number;
    dismissToast(id);
    expect(hideToast).toHaveBeenCalledTimes(1);
  });

  it("dismissAllToasts hides every active toast", () => {
    dismissAllToasts();
    showSuccessToast(`A-${uniqueSuffix()}`);
    showSuccessToast(`B-${uniqueSuffix()}`);
    hideToast.mockClear();
    dismissAllToasts();
    expect(hideToast).toHaveBeenCalledTimes(2);
  });
});

describe("resource convenience toasts", () => {
  beforeEach(() => {
    ToastifyMock.mockClear();
  });

  it("fetch success/error", () => {
    showFetchSuccessToast(`Items-${uniqueSuffix()}`);
    expect(lastText()).toContain("loaded successfully");
    showFetchErrorToast(`Items-${uniqueSuffix()}`);
    expect(lastText()).toContain("Failed to load");
  });

  it("save success/error", () => {
    showSaveSuccessToast(`Profile-${uniqueSuffix()}`);
    expect(lastText()).toContain("saved successfully");
    showSaveErrorToast(`Profile-${uniqueSuffix()}`, "oops");
    const text = lastText();
    expect(text).toContain("Failed to save");
    expect(text).toContain("oops");
  });

  it("update + delete success/error", () => {
    showUpdateSuccessToast(`Item-${uniqueSuffix()}`);
    expect(lastText()).toContain("updated successfully");
    showUpdateErrorToast(`Item-${uniqueSuffix()}`);
    expect(lastText()).toContain("Failed to update");
    showDeleteSuccessToast(`Item-${uniqueSuffix()}`);
    expect(lastText()).toContain("deleted successfully");
    showDeleteErrorToast(`Item-${uniqueSuffix()}`);
    expect(lastText()).toContain("Failed to delete");
  });
});
