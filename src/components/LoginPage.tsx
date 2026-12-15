import React, { useState } from "react";
import { FileText } from "lucide-react";

export function LoginPage({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Contraseña incorrecta");
        return;
      }

      onSuccess();
    } catch {
      setError("Error de conexión");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-container animate-fade-up">
        <div className="login-brand">
          <div className="login-mark">
            <FileText size={24} />
          </div>
          <h1>Honda</h1>
          <p>Gestión de Órdenes</p>
        </div>

        <form onSubmit={handleSubmit} className="login-card card">
          <label className="field-label" htmlFor="password">
            Contraseña
          </label>
          <input
            id="password"
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            enterKeyHint="go"
            autoFocus
          />

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="btn btn-primary btn-block btn-lg login-submit"
            disabled={loading || !password}
          >
            {loading ? "Entrando..." : "Entrar"}
          </button>
        </form>

        <p className="login-footnote">
          Instálala en tu teléfono para escanear órdenes con la cámara.
        </p>
      </div>
    </div>
  );
}
