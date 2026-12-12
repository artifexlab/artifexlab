const io = new IntersectionObserver(
  (es) => es.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add('visivel'); io.unobserve(e.target); }
  }),
  { threshold: 0.12 }
);
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

// Botão flutuante só aparece depois que os CTAs do hero saem da tela.
const flutuante = document.querySelector('.flutuante');
const acoes = document.querySelector('.hero__acoes');
new IntersectionObserver(
  (es) => es.forEach((e) =>
    flutuante.classList.toggle('visivel', !e.isIntersecting && e.boundingClientRect.top < 0)
  ),
  { threshold: 0 }
).observe(acoes);
