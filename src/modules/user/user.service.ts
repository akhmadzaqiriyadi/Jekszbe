import { type UserFilters, userRepository } from "./user.repository";

// ---------------------------------------------------------------------------
// User Service — business logic layer
// ---------------------------------------------------------------------------
export const userService = {
  async listUsers(filters: UserFilters) {
    return userRepository.findAll(filters);
  },

  async getUserById(id: string) {
    const user = await userRepository.findById(id);
    if (!user) throw new Error("User not found");
    return user;
  },

  async createUser(data: { name: string; email: string; password: string; roleId?: string }) {
    const existing = await userRepository.findByEmail(data.email);
    if (existing) throw new Error("Email already in use");

    const hashed = await Bun.password.hash(data.password);
    return userRepository.create({ ...data, password: hashed });
  },

  async updateUser(
    id: string,
    data: Partial<{
      name: string;
      email: string;
      password: string;
      roleId: string;
      isActive: boolean;
    }>
  ) {
    const existing = await userRepository.findById(id);
    if (!existing) throw new Error("User not found");

    if (data.password) {
      data.password = await Bun.password.hash(data.password);
    }
    return userRepository.update(id, data);
  },

  async deleteUser(id: string) {
    const deleted = await userRepository.softDelete(id);
    if (!deleted) throw new Error("User not found");
  },

  async restoreUser(id: string) {
    const restored = await userRepository.restore(id);
    if (!restored) throw new Error("User not found");
  },

  async bulkCreateUsers(data: Array<{ name: string; email: string; password: string; roleId?: string }>) {
    return userRepository.bulkCreateUsers(data);
  },
};
