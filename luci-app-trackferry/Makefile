include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-trackferry
PKG_VERSION:=1.5.4
PKG_RELEASE:=1
PKG_MAINTAINER:=WorkBuddy
PKG_LICENSE:=MIT

LUCI_TITLE:=TrackFerry LuCI App (binary mode)
LUCI_DESCRIPTION:=Manage the official TrackFerry Linux binary from LuCI: status, ports, config, crash guard and resumable GitHub updates.
LUCI_DEPENDS:=+luci-base +rpcd-mod-file +curl +ca-certificates
LUCI_PKGARCH:=all
LUCI_URL:=https://github.com/madrays/trackferry

include $(TOPDIR)/feeds/luci/luci.mk

$(eval $(call BuildPackage,luci-app-trackferry))
