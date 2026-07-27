// TODO: export a createPool(connectionString) that returns a pg.Pool,
// shared by every service's repositories. One pool factory here keeps
// connection settings (max clients, idle timeout) consistent across
// bot-gateway/parser-worker/scheduler/notifier.
