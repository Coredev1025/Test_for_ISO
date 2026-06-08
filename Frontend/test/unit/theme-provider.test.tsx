import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

vi.mock("next-themes", () => ({
  ThemeProvider: ({ children, ...props }: any) =>
    React.createElement(
      "div",
      { "data-testid": "next-themes-wrap", "data-attribute": props.attribute },
      children
    ),
}));

import { ThemeProvider } from "@/components/theme-provider";

describe("ThemeProvider", () => {
  it("renders children", () => {
    render(
      <ThemeProvider attribute="class" defaultTheme="dark">
        <span data-testid="child">Hello</span>
      </ThemeProvider>
    );
    expect(screen.getByTestId("child")).toHaveTextContent("Hello");
  });

  it("renders the NextThemesProvider wrap after mount", () => {
    render(
      <ThemeProvider attribute="class">
        <span data-testid="child">Hi</span>
      </ThemeProvider>
    );
    expect(screen.getByTestId("next-themes-wrap")).toHaveAttribute(
      "data-attribute",
      "class"
    );
  });
});
