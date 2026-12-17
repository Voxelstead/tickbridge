package lab;

import org.bukkit.*;
import org.bukkit.entity.Player;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.event.*;
import org.bukkit.event.inventory.*;
import org.bukkit.inventory.*;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.java.JavaPlugin;
import net.kyori.adventure.text.Component;
import java.util.*;

public final class LabShop extends JavaPlugin implements Listener {
    private final Map<Inventory,UUID> menus = new IdentityHashMap<>();
    private NamespacedKey coins, sold, purchases;
    private final Map<Inventory,String> orders = new IdentityHashMap<>();
    private NamespacedKey orderKey(String key) { return new NamespacedKey(this, "order_" + key); }
    private void orderStatus(Player p, String key) {
        var store = p.getPersistentDataContainer();
        String record = store.get(orderKey(key), PersistentDataType.STRING);
        p.sendMessage("LAB ORDER " + key + " " + (record == null ? "ABSENT" : "PAID " + record)
            + " balance=" + balance(p) + " debits=" + store.getOrDefault(purchases, PersistentDataType.INTEGER, 0));
    }
    private final Set<Inventory> consumed = Collections.newSetFromMap(new IdentityHashMap<>());
    private Material product;

    @Override public void onEnable() {
        coins = new NamespacedKey(this, "coins");
        purchases = new NamespacedKey(this, "purchases");
        sold = new NamespacedKey(this, "sold");
        product = Material.getMaterial("POPLAR_PLANKS");
        if (product == null) product = Material.OAK_PLANKS;
        getServer().getPluginManager().registerEvents(this, this);
        Location table = Bukkit.getWorlds().getFirst().getSpawnLocation().add(-2, 0, 0);
        if (table.getBlock().getType().isAir()) table.getBlock().setType(Material.CRAFTING_TABLE);
        Location storage = Bukkit.getWorlds().getFirst().getSpawnLocation().add(0, 0, 2);
        if (storage.getBlock().getType().isAir()) storage.getBlock().setType(Material.CHEST);
        getLogger().info("LAB_READY " + Bukkit.getMinecraftVersion() + " " + product);
    }
    private int balance(Player player) {
        return player.getPersistentDataContainer().getOrDefault(coins, PersistentDataType.INTEGER, 100);
    }
    private void report(Player p, String action) {
        int count = 0;
        for (ItemStack i : p.getInventory().getStorageContents())
            if (i != null && i.getType() == product) count += i.getAmount();
        Material placed = p.getWorld().getSpawnLocation().add(2,0,0).getBlock().getType();
        String message = "LAB " + action + " balance=" + balance(p) + " count=" + count
             + " item=" + product.getKey() + " uuid=" + p.getUniqueId()
             + " x=" + p.getLocation().getBlockX() + " z=" + p.getLocation().getBlockZ()
             + " plot=" + placed.getKey();
        getLogger().info(message);
        p.sendMessage(message);
    }
    @Override public boolean onCommand(CommandSender who, Command cmd, String label, String[] args) {
        if (!(who instanceof Player p) || !p.getName().matches("Lab[A-Za-z0-9_]{1,13}")) return true;
        if (args.length > 1 || (args.length == 1 && !args[0].matches("[a-f0-9]{64}"))) return true;
        switch (cmd.getName()) {
            case "laborder" -> {
                if (args.length == 1) orderStatus(p, args[0]);
            }
            case "labshop" -> {
                Inventory inv = Bukkit.createInventory(null, 9, Component.text("Lab Shop"));
                inv.setItem(4, new ItemStack(product, 4));
                inv.setItem(6, new ItemStack(product, 4));
                if (args.length == 1) {
                    if (p.getPersistentDataContainer().has(orderKey(args[0]))) {
                        orderStatus(p, args[0]);
                        return true;
                    }
                    orders.put(inv, args[0]);
                }
                menus.put(inv, p.getUniqueId());
                p.openInventory(inv);
            }
            case "labhome" -> {
                p.teleport(p.getWorld().getSpawnLocation().add(0.5, 0, 0.5));
                getServer().getScheduler().runTask(this, () -> report(p, "HOME"));
            }
            case "labbalance" -> report(p, "STATE");
        }
        return true;
    }
    @EventHandler public void close(InventoryCloseEvent event) {
        orders.remove(event.getInventory());
        menus.remove(event.getInventory());
        consumed.remove(event.getInventory());
    }
    @EventHandler public void drag(InventoryDragEvent event) {
        if (menus.containsKey(event.getInventory())) event.setCancelled(true);
    }
    @EventHandler public void click(InventoryClickEvent event) {
        Inventory top = event.getView().getTopInventory();
        UUID owner = menus.get(top);
        if (owner == null) return;
        event.setCancelled(true);
        if (!(event.getWhoClicked() instanceof Player p) || !owner.equals(p.getUniqueId())) return;
        if (consumed.contains(top)) return;
        int slot = event.getRawSlot();
        if ((slot != 4 && slot != 6) || event.getClick() != ClickType.LEFT ||
            balance(p) < 20 || p.getInventory().firstEmpty() < 0) {
            report(p, "DENIED");
            return;
        }
        if (top.getItem(slot) == null) return;
        String key = orders.get(top);
        var account = p.getPersistentDataContainer();
        int debits = account.getOrDefault(purchases, PersistentDataType.INTEGER, 0);
        if (key != null && account.has(orderKey(key))) { orderStatus(p, key); return; }
        if (debits >= 256 || (key != null && slot != 4)) { report(p, "DENIED"); return; }
        // All of this runs on the Paper server thread. Slot 6 has one unit per world.
        if (slot == 6) {
            var stock = p.getWorld().getPersistentDataContainer();
            if (stock.has(sold)) { report(p, "SOLD_OUT"); return; }
            stock.set(sold, PersistentDataType.BYTE, (byte) 1);
        }
        consumed.add(top);
        top.setItem(slot, null);
        p.getPersistentDataContainer().set(coins, PersistentDataType.INTEGER, balance(p)-20);
        p.getInventory().addItem(new ItemStack(product, 4));
        account.set(purchases, PersistentDataType.INTEGER, debits + 1);
        if (key != null) {
            account.set(orderKey(key), PersistentDataType.STRING, "price=20 units=4");
            for (Player witness : Bukkit.getOnlinePlayers()) {
                if (witness != p) witness.sendMessage("LAB SALE " + key + " " + p.getName() + " units=4");
            }
        }
        getServer().getScheduler().runTask(this, () -> {
            if (p.getOpenInventory().getTopInventory() == top) p.closeInventory();
            report(p, "BOUGHT");
        });
    }
}
