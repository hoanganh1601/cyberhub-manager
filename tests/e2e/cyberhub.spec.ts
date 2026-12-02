import { expect, test } from "@playwright/test";

test.describe("CyberHub Manager v2 E2E (Desktop 1440px & Mobile 390px)", () => {
  test("Staff portal end-to-end navigation across all v2 modules with zero console errors", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });
    page.on("pageerror", (err) => {
      errors.push(`pageerror: ${err.message}`);
    });

    await page.goto("/login");
    await expect(page.getByText("Đăng nhập hệ thống")).toBeVisible();

    // Smoke-check Customer Email Activation & Recovery public route
    await page.goto("/reset-password");
    await expect(page.getByText(/Email kích hoạt & Khôi phục mật khẩu/i)).toBeVisible();
    await page.goto("/login");

    // Smoke-check Customer Self-Registration toggle
    await page.getByRole("button", { name: /^Hội viên Gaming$/i }).click();
    await page.getByRole("button", { name: /Đăng ký ngay/i }).click();
    await expect(page.getByText("Đăng ký Hội viên mới")).toBeVisible();
    await page.getByRole("button", { name: /Quay lại đăng nhập/i }).click();
    await page.getByRole("button", { name: /^Nhân viên quầy$/i }).click();

    // Quick-login as quanly01 (MANAGER)
    await page.getByRole("button", { name: /Quản lý cơ sở/i }).click();
    await page.getByRole("button", { name: /Đăng nhập ngay/i }).click();

    // Dashboard Floor Plan loads
    await expect(page.getByRole("heading", { name: /Trung tâm điều hành dàn máy/i })).toBeVisible();

    // Navigate through all staff business domain routes
    for (const [path, headingRegex] of [
      ["/customers", /Khách hàng & Quản trị ví/i],
      ["/invoices", /Quản lý hóa đơn & Hoàn tiền/i],
      ["/revenue", /Doanh thu & Dự báo vận hành/i],
      ["/pos", /POS F&B & Bếp KDS/i],
      ["/backoffice", /Hậu cần & Vận hành Back-Office/i],
      ["/admin", /Quản trị Chuỗi & Nhân sự/i],
      ["/assistant", /Trợ lý Quản trị AI/i],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: headingRegex })).toBeVisible();
      if (path === "/invoices") {
        await expect(page.getByRole("button", { name: /Xuất Excel CSV/i })).toBeVisible();
        const printBtn = page.getByRole("button", { name: /In hóa đơn/i }).first();
        if ((await printBtn.count()) > 0) {
          await printBtn.click();
          await expect(page.getByText(/PHIẾU TÍNH TIỀN/i).first()).toBeVisible();
          await expect(page.getByRole("button", { name: /^Hóa đơn CyberHub/i })).toBeVisible();
          await page.getByRole("button", { name: /^Phiếu nhiệt 80mm$/i }).click();
          await expect(page.getByText(/CYBERHUB MANAGER/i).first()).toBeVisible();
          await page.getByRole("button", { name: /^Đóng$/i }).last().click();
        }
      }
      if (path === "/revenue") {
        await expect(page.getByRole("button", { name: /Xuất Excel CSV/i })).toBeVisible();
      }
    }

    // Verify Inventory Recipe BOM, Procurement & Commercial tabs in Back-Office
    await page.goto("/backoffice");
    await page.getByRole("button", { name: /Kho & Kiểm kê/i }).click();
    await expect(page.getByText(/Định mức công thức món ăn/i)).toBeVisible();
    await page.getByRole("button", { name: /Mua hàng & NCC/i }).click();
    await expect(page.getByText(/Chuỗi mua hàng/i)).toBeVisible();
    await page.getByRole("button", { name: /Đối tác thương mại/i }).click();
    await expect(page.getByText(/Bảng quyết toán đối tác/i)).toBeVisible();

    // Verify Admin Hub HR, Promotions, Rewards & VietQR Bank Settings panels
    await page.goto("/admin");
    await expect(page.getByText(/Bước 1 · Hồ sơ nhân sự HR/i)).toBeVisible();
    await page.getByRole("button", { name: /Khuyến mãi & Hạng TV/i }).click();
    await expect(page.getByText(/Chính sách thưởng nạp ví/i)).toBeVisible();
    await page.getByRole("button", { name: /Voucher · Game · Quảng cáo/i }).click();
    await expect(page.getByText(/Vòng quay may mắn/i)).toBeVisible();
    await page.getByRole("button", { name: /Thanh toán VietQR/i }).click();
    await expect(page.getByText(/Tài khoản nhận chuyển khoản VietQR NAPAS/i)).toBeVisible();

    // Trigger AI Assistant live analysis & verify rich Markdown renders cleanly (zero raw ** markers)
    await page.goto("/assistant");
    await expect(page.getByText(/\*\*/)).toHaveCount(0);
    await page.getByPlaceholder(/Hỏi trợ lý về doanh thu/i).fill("Tổng hợp doanh thu và cảnh báo kho?");
    await page.getByRole("button", { name: /^Gửi$/i }).click();
    await expect(page.getByText(/Engine:/i)).toBeVisible();
    await expect(page.getByText(/\*\*/)).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test("Separated ADMIN sees only account provisioning & redirects away from business routes", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });
    page.on("pageerror", (err) => {
      errors.push(`pageerror: ${err.message}`);
    });

    await page.goto("/login");
    await page.getByRole("button", { name: /Quản trị hệ thống/i }).click();
    await page.getByRole("button", { name: /Đăng nhập ngay/i }).click();

    // Lands directly on /admin under separated policy
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByText(/Policy: separated/i)).toBeVisible();
    await expect(page.getByText(/Bước 1 · Hồ sơ nhân sự HR/i)).toBeVisible();
    await expect(page.getByText(/Bước 2 · Tài khoản đăng nhập & Bảo mật/i)).toBeVisible();

    // ADMIN cannot create HR profiles or see business management tabs
    await expect(page.getByRole("button", { name: /Lập hồ sơ nhân sự/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Cơ sở & Chi nhánh/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Khuyến mãi & Hạng TV/i })).toHaveCount(0);

    // Clicking "Cấp tài khoản" on an unassigned HR profile auto-populates Vietnamese slug username & CSPRNG temp password
    const provisionBtn = page.getByRole("button", { name: /^Cấp tài khoản$/i }).first();
    await expect(provisionBtn).toBeVisible();
    await provisionBtn.click();
    await expect(page.getByText(/Tự động từ HR/i)).toBeVisible();
    await expect(page.locator('input[placeholder="leminhanh"]')).toHaveValue(/^[a-z0-9]{4,}$/);
    await expect(page.locator('input[placeholder="CH-XXXX-XXXX"]')).toHaveValue(
      /^CH-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/,
    );
    await page.getByRole("button", { name: /^Hủy$/i }).click();

    // Direct URL access to operational routes must redirect back to /admin with 0 errors
    for (const blockedPath of ["/", "/pos", "/revenue", "/assistant"]) {
      await page.goto(blockedPath);
      await expect(page).toHaveURL(/\/admin$/);
    }

    // Unmount SPA cleanly, clear cookies, and verify INVENTORY (thukho01) ONLY sees warehouse/procurement/maintenance & redirects away from counter/customer/admin routes
    await page.goto("about:blank");
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByRole("button", { name: /Thủ kho/i }).click();
    await page.getByRole("button", { name: /Đăng nhập ngay/i }).click();
    await expect(page).toHaveURL(/\/backoffice$/);
    await expect(page.getByRole("heading", { name: /Hậu cần & Vận hành Back-Office/i })).toBeVisible();
    for (const forbiddenNav of [/^Dàn máy$/i, /^Khách hàng & Ví$/i, /^Hóa đơn$/i, /^Quản trị & Nhân sự$/i]) {
      await expect(page.getByRole("link", { name: forbiddenNav })).toHaveCount(0);
    }
    for (const blockedInvPath of ["/", "/customers", "/invoices", "/admin", "/revenue"]) {
      await page.goto(blockedInvPath);
      await expect(page).toHaveURL(/\/backoffice$/);
    }

    // Unmount SPA cleanly, clear cookies, and verify KITCHEN (bep01) ONLY sees POS KDS + inventory/maintenance + AI, hides POS revenue KPI, and redirects away from counter/customer/admin routes
    await page.goto("about:blank");
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByRole("button", { name: /Bếp KDS/i }).click();
    await page.getByRole("button", { name: /Đăng nhập ngay/i }).click();
    await expect(page).toHaveURL(/\/pos$/);
    await expect(page.getByRole("heading", { name: /POS F&B & Bếp KDS/i })).toBeVisible();
    await expect(page.getByText(/Doanh thu POS đã thu/i)).toHaveCount(0);
    await expect(page.getByText(/Đơn đã hoàn tất/i)).toBeVisible();
    for (const forbiddenNav of [/^Dàn máy$/i, /^Khách hàng & Ví$/i, /^Hóa đơn$/i, /^Quản trị & Nhân sự$/i, /^Cổng Khách Gaming$/i]) {
      await expect(page.getByRole("link", { name: forbiddenNav })).toHaveCount(0);
    }
    for (const blockedKitchenPath of ["/", "/customers", "/invoices", "/admin", "/revenue"]) {
      await page.goto(blockedKitchenPath);
      await expect(page).toHaveURL(/\/pos$/);
    }

    expect(errors).toEqual([]);
  });

  test("Customer Gaming Portal mobile & desktop ordering, wheel, and voucher flow", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });
    page.on("pageerror", (err) => {
      errors.push(`pageerror: ${err.message}`);
    });

    await page.goto("/login");
    await page.getByRole("button", { name: /Hội viên \(ngồi PC05\)/i }).click();
    await page.getByRole("button", { name: /Đăng nhập ngay/i }).click();

    await expect(page).toHaveURL(/\/customer$/);
    await expect(page.getByText(/Ví Gaming Realtime/i)).toBeVisible();
    await expect(page.getByText(/Đang chơi tại PC05/i)).toBeVisible();

    // Verify VndInput live Vietnamese thousands auto-formatting (100 -> 100, 1000 -> 1.000, 100000 -> 100.000)
    const quoteInput = page.getByLabel("Số tiền nạp ước tính (VND)");
    await expect(quoteInput).toHaveValue("100.000");
    await quoteInput.fill("100");
    await expect(quoteInput).toHaveValue("100");
    await quoteInput.fill("1000");
    await expect(quoteInput).toHaveValue("1.000");
    await quoteInput.fill("100000");
    await expect(quoteInput).toHaveValue("100.000");

    // Verify dynamic NAPAS VietQR modal + Demo Bank Webhook auto-settlement via Realtime SSE
    await page.getByRole("button", { name: /Nạp ví VietQR 24\/7/i }).click();
    await expect(page.getByText(/CYBERHUB · VIETQR 24\/7/i)).toBeVisible();
    await page.getByRole("button", { name: /Giả lập NH báo có/i }).click();
    await expect(page.getByText(/Thanh toán VietQR thành công!/i)).toBeVisible();
    await page.getByRole("button", { name: /^Hoàn tất$/i }).click();

    // Switch to Food & Drink Menu tab and verify PC05 ordering ready
    await page.locator("button:visible", { hasText: /Đặt đồ ăn/i }).first().click();
    await expect(page.getByText(/Đang ngồi máy/i)).toBeVisible();

    // Switch to Game & Xu tab, verify all mini-games (including Bubble Blast & Candy Match), Leaderboard, and Partner Game
    await page.locator("button:visible", { hasText: /Game & Xu/i }).first().click();
    await expect(page.getByText(/Vòng quay CyberHub/i)).toBeVisible();
    await expect(page.getByText(/Bảng xếp hạng Game Center/i)).toBeVisible();
    for (const gameRegex of [
      /Suika Merge/i,
      /Aim Lab Pro/i,
      /Cyber Wordle/i,
      /Flappy Cyber/i,
      /Neon Mines/i,
      /Bubble Blast/i,
      /Candy Match/i,
    ]) {
      await expect(page.getByRole("button", { name: gameRegex })).toBeVisible();
    }
    await page.getByRole("button", { name: /Bubble Blast/i }).click();
    await expect(page.getByRole("dialog", { name: /Bubble Blast/i })).toBeVisible();
    await page.getByRole("button", { name: /Đóng mini-game/i }).click();
    await page.getByRole("button", { name: /Candy Match/i }).click();
    await expect(page.getByRole("dialog", { name: /Candy Match/i })).toBeVisible();
    await page.getByRole("button", { name: /Đóng mini-game/i }).click();
    await page.getByRole("button", { name: /Aim Lab Pro/i }).click();
    await expect(page.getByRole("dialog", { name: /Aim Lab Pro/i })).toBeVisible();
    await page.getByRole("button", { name: /Đóng mini-game/i }).click();
    await page.getByRole("button", { name: /Neon Mines/i }).click();
    await expect(page.getByRole("dialog", { name: /Neon Mines/i })).toBeVisible();
    await page.getByRole("button", { name: /Đóng mini-game/i }).click();
    await page.getByRole("button", { name: /Giải đấu CyberHub Arena Q4/i }).click();
    await expect(page.getByRole("dialog", { name: /Game đối tác/i })).toBeVisible();
    await page.getByRole("button", { name: /Đóng game đối tác/i }).click();

    // Switch to Vouchers tab
    await page.locator("button:visible", { hasText: /Voucher/i }).first().click();
    await expect(page.getByText(/Kho Voucher của tôi/i)).toBeVisible();

    // Verify top-right Gamer Account dropdown menu & redesigned Profile/Security center
    await page.getByRole("button", { name: /Menu tài khoản hội viên/i }).click();
    await expect(page.getByRole("menuitem", { name: /Hồ sơ & Ảnh đại diện/i })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Đăng xuất tài khoản/i })).toBeVisible();
    await page.getByRole("menuitem", { name: /Hồ sơ & Ảnh đại diện/i }).click();
    await expect(page.getByText(/Trung tâm Tài khoản & Bảo mật/i)).toBeVisible();
    await page.getByRole("button", { name: /Bảo mật & Mật khẩu/i }).click();
    await expect(page.getByText(/Độ mạnh mật khẩu/i)).toBeVisible();
    await expect(page.getByText(/auth_version/i)).toHaveCount(0);

    expect(errors).toEqual([]);
  });
});
