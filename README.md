# Presupuesto de reparación

Herramienta para talleres de reparación de móviles que preparan presupuestos a mano o por WhatsApp y necesitan saber en qué punto está cada dispositivo, cuánto cuesta y cuánto queda por cobrar.

Funciona directamente en el navegador, sin registro y sin conexión después de la primera visita.

![Documento de ejemplo con datos ficticios](docs/documento.png)

## Funciones

- Datos de la tienda, logotipo, tarifa de mano de obra, IVA y condiciones predeterminadas.
- Presupuestos y órdenes con numeración consecutiva, datos del cliente, dispositivo, comprobación del IMEI y estado del dispositivo al recibirlo.
- Piezas, mano de obra por horas o a precio fijo, descuentos e IVA.
- Costes y margen visibles solo para la tienda. El margen descuenta únicamente el coste de las piezas.
- Seguimiento por estados: presupuesto, aceptado, en reparación, listo, entregado y cancelado, con historial.
- Registro de anticipos y pagos.
- Búsqueda y filtros por estado.
- Firma del cliente en pantalla.
- Documento para imprimir o guardar como PDF, con código QR que contiene el número de orden.
- Resumen editable para compartir por WhatsApp.
- Copia de seguridad completa en JSON, restauración y exportación CSV.

## Cómo se usa

1. Abre la aplicación y, si quieres, rellena **Mi tienda**.
2. Pulsa **Nueva orden** y completa los datos del cliente, el dispositivo y la avería.
3. Añade las piezas y la mano de obra. Introduce los precios sin IVA.
4. Guarda la orden y abre el documento para imprimirlo o compartirlo.
5. Actualiza el estado y registra los pagos hasta la entrega.

Puedes cargar un ejemplo claramente marcado como ficticio y eliminarlo después.

Para ejecutarla en local, desde esta carpeta:

```sh
python3 -m http.server 8080
```

Después abre `http://localhost:8080`. También puedes abrir `index.html` directamente, aunque la instalación y el modo sin conexión requieren HTTPS o localhost.

## Pruebas

```sh
npm test
```

## Privacidad

Los datos se guardan en el navegador del dispositivo, en IndexedDB (o en localStorage si no está disponible). No se suben a ningún servidor ni se sincronizan entre dispositivos. WhatsApp solo recibe el mensaje si decides abrirlo y enviarlo.

Descarga copias de seguridad desde **Copias y datos**. Si borras los datos del navegador, perderás las órdenes que no hayas exportado. El documento generado es un presupuesto o una orden de reparación, no una factura.

## Publicación

El flujo `.github/workflows/pages.yml` ejecuta las pruebas y publica el sitio en GitHub Pages. En el repositorio, configura **Settings → Pages → Source** como **GitHub Actions**.

## Licencia

MIT. Los códigos QR se generan con [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), también bajo licencia MIT.
