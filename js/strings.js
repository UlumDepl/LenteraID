/**
 * Pusat Teks Antarmuka Lentera ID
 */
window.LENTERA_STRINGS = {
  login: {
    title: "Masuk ke Lentera ID",
    fileProtocolError: "Masuk dengan Google memerlukan alamat web HTTP atau HTTPS.",
    firebaseUnavailable: "Konfigurasi Firebase belum tersedia atau koneksi terputus.",
    success: "Berhasil masuk."
  },

  nav: {
    chat: "Obrolan Belajar",
    game: "Arena Games",
    newChat: "Obrolan Baru",
    logout: "Keluar"
  },

  views: {
    chatTitle: "Lentera Ai",
    chatSubtitle: "Asisten belajar Bahasa Indonesia.",
    gameTitle: "Arena Games",
    gameSubtitle: "Pilih permainan, atur mode, lalu mulai Solo atau bersama teman.",
    copyrightTitle: "Tentang",
    copyrightSubtitle: "Universitas Muhadi Setiabudi Brebes"
  },

  chat: {
    welcomeTitle: "Mulai Diskusi Bahasa Indonesia",
    welcomeDesc: "Tulis pertanyaanmu tentang ejaan, kata baku, tanda baca, atau kalimat efektif.",
    placeholder: "Tulis pertanyaan Bahasa Indonesia...",
    emptyHistory: "Belum ada riwayat obrolan.",
    quotaReached: "Batas kuota pesan per jam telah tercapai. Silakan coba lagi pada jam berikutnya.",
    blockedFallback: "Akun Anda sedang dibatasi oleh administrator.",
    serverNotConfigured: "Peladen obrolan belum terhubung. Untuk uji lokal, isi LOCAL_GEMINI_API_KEY di js/env.js, atau deploy Cloudflare Worker dan isi ENGINE_PROXY_URL.",
    needGoogle: "Masuk dengan akun Google diperlukan untuk mengirim pesan."
  },

  moderator: {
    kickedNotice: "Anda dikeluarkan dari ruang Arena Game oleh Moderator."
  }
};
